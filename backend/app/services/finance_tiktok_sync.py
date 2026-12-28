"""Local snapshots of TikToday. Save all enabled shops together or none."""
from datetime import date, datetime, timedelta

from fastapi import HTTPException
from sqlalchemy import select, text

from ..core.deps import audit
from ..engines import tiktok_costs, tiktok_sync, tiktok_dashboard
from ..engines.common import date_range
from ..models import FactRow
from . import finance_orders, tiktok_shops, tiktoday as tt

ORDERS = "tiktokApiOrders"
RECEIPTS = "tiktokApiStatements"
# 31-day windows read past the period to find late settlements; every statement costs one API call.
LATE_WINDOWS = 2


def _days(start, end):
    today = datetime.now(tt.VN_TZ).date().isoformat()
    if start > today:
        raise HTTPException(422, "Hãy chọn ngày từ hôm nay trở về trước.")
    return date_range(start, min(end, today))


def _shops(db, ws):
    return {s["shop_id"]: s for s in tiktok_shops.active(db, ws)}


def _rows(db, ws, days):
    return db.scalars(select(FactRow).where(
        FactRow.workspace_id == ws, FactRow.kind.in_((ORDERS, RECEIPTS)), FactRow.channel == "tiktok",
        FactRow.row_date >= date.fromisoformat(days[0]),
        (FactRow.kind == RECEIPTS) | (FactRow.row_date <= date.fromisoformat(days[-1]))))


def report(db, ws, start, end, *, detail=False):
    if detail and start != end:
        raise HTTPException(422, "Chọn một ngày để xem từng đơn.")
    days = _days(start, end)
    shops = _shops(db, ws)
    sales, receipts = _snapshots(db, ws, days, shops)
    data = _summary(days, shops, sales, receipts, detail)
    return {**data, "from": days[0], "to": days[-1], "linked": all(s["linked"] for s in shops.values())}


def _snapshots(db, ws, days, shops):
    sales, receipts = {}, {}
    for row in _rows(db, ws, days):
        shop = row.payload["shop"]
        if shop in shops:
            target = sales if row.kind == ORDERS else receipts
            target[shop, row.row_date.isoformat()] = row.payload
    return sales, receipts


def _summary(days, shops, sales, receipts, detail):
    try:
        return tiktok_sync.summary(days, {k: s["name"] for k, s in shops.items()}, sales, receipts, detail)
    except ValueError as exc:
        raise HTTPException(409, str(exc)) from None


def dashboard(db, ws, start, end, resolver, assumptions):
    # A period is read wholly from one source: synced days and file rows are never spliced together.
    if not db.scalar(select(FactRow.id).where(FactRow.workspace_id == ws, FactRow.channel == "tiktok",
                                              FactRow.kind == ORDERS).limit(1)):
        return None
    days = date_range(start, min(end, datetime.now(tt.VN_TZ).date().isoformat()))
    shops = _shops(db, ws)
    sales, receipts = _snapshots(db, ws, days, shops) if days else ({}, {})
    summary = _summary(days, shops, sales, receipts, True)
    # A period that was never synced keeps using its imported file, when it has one.
    if not sales and db.scalar(select(FactRow.id).where(
            FactRow.workspace_id == ws, FactRow.kind == "tiktokRows",
            FactRow.row_date >= date.fromisoformat(start), FactRow.row_date <= date.fromisoformat(end)).limit(1)):
        return None
    return tiktok_dashboard.parse(summary, sales, receipts, resolver, assumptions,
                                  tiktok_shops.product_codes(db, ws), all(s["linked"] for s in shops.values()))


def _components(row):
    # Whitelist only signed financial fields, never persist the original response.
    fees = {}
    for part in row["fees"]:
        fees[part["name"]] = fees.get(part["name"], 0) + part["amount"]
    remainder = tt._vnd(row["fee"]) - sum(fees.values())
    if remainder:
        fees["Phí và thuế chưa tách"] = remainder
    return {"fees": fees, "shipping": tt._vnd(row["shipping"]), "shippingParts": row["shippingParts"],
            "adjustment": tt._vnd(row["adjustment"]), "embeddedAds": sum(row["adsParts"].values())}


def _pending_components(tx):
    if tx.get("est_fee_tax_amount") is None:
        return {}
    data = {**tx, **{key: tx.get("est_" + key) for key in
                     ("revenue_amount", "settlement_amount", "fee_tax_amount", "shipping_cost_amount", "adjustment_amount")}}
    row = tt.operating_transactions({"transactions": [data]})[0][0]
    return {"net": tt._vnd(row["settlement"]), **_components(row)}


def _items(order):
    seen, items = set(), []
    for item in order.get("line_items") or []:
        if item.get("display_status") == "CANCELLED":
            continue
        if item.get("id") is not None:
            key = _id(item["id"])
            if key in seen:
                raise tt.TikTodayError("Trùng dòng sản phẩm trong đơn. Chưa lưu kỳ này.")
            seen.add(key)
        qty = tt._vnd(item.get("quantity", 1))
        if qty < 1:
            raise tt.TikTodayError("Số lượng sản phẩm không hợp lệ.")
        price = item.get("sale_price")
        items.append({"pid": str(item.get("product_id") or ""), "product": str(item.get("product_name") or "")[:300],
                      "sku": str(item.get("sku_name") or "")[:500], "code": str(item.get("seller_sku") or "")[:100],
                      "qty": qty, "price": tt._vnd(price) if price not in (None, "") else None})
    return items


def _id(value):
    if isinstance(value, bool) or not isinstance(value, (str, int)) or not str(value).strip():
        raise tt.TikTodayError("Thiếu mã đơn, giao dịch hoặc sao kê. Chưa lưu kỳ này.")
    return str(value)


def _check_currency(row):
    if row.get("currency") != "VND":
        raise tt.TikTodayError("Chưa xác nhận được đơn vị VND trên từng giao dịch và sao kê.")


def _bill(client, shop, statement, seen):
    _check_currency(statement)
    sid = _id(statement["id"])
    raw = client.statement_transactions(shop, sid)["transactions"]
    source = tt._vnd(statement.get("settlement_amount"))
    if source != sum(tt._vnd(t.get("settlement_amount")) for t in raw):
        raise tt.TikTodayError(f"Sao kê {sid} lệch tổng giao dịch. Giữ nguyên dữ liệu cũ.")
    lines, operating = [], []
    for tx in raw:
        _check_currency(tx)
        tid = _id(tx.get("id") or tx.get("transaction_id"))
        if tid in seen or str(tx.get("statement_id", sid)) != sid:
            raise tt.TikTodayError("Giao dịch trùng hoặc sai mã sao kê.")
        seen.add(tid)
        kind = _id(tx.get("type"))
        if tiktok_costs.is_advance(kind):
            continue
        row = tt.operating_transactions({"transactions": [tx]})[0][0]
        order = _id(tx.get("order_id")) if kind == "ORDER" else row["order_id"]
        amount = tt._vnd(row["settlement"])
        revenue = tt._vnd(tx.get("revenue_amount")) if kind == "ORDER" else 0
        lines.append({"id": tid, "order": order, "type": kind, "net": amount, "revenue": revenue,
                      "label": row["adjustmentLabel"], **_components(row)})
        operating.append(row)
    result = tiktok_costs.statement(operating)
    net = sum(t["net"] for t in lines)
    if "Đơn chưa khớp số tiền" in result["unknown"] or result.get("net", net) != net:
        raise tt.TikTodayError(f"Sao kê {sid} có đơn lệch doanh thu, phí hoặc điều chỉnh.")
    return {"id": sid, "source": source, "net": net, "lines": lines, "count": len(raw),
            "payment": statement.get("payment_status") or "",
            "revenue": sum(t["revenue"] for t in lines),
            "review": len(result["unknown"]) + len(result.get("audit", {}).get("review", []))}


def _read(client, shop, days, now):
    start = datetime.fromisoformat(days[0]).replace(tzinfo=tt.VN_TZ)
    end = min(now + timedelta(seconds=1), start + timedelta(days=len(days)))
    since, until = int(start.timestamp()), int(end.timestamp())
    sales = {d: {"orders": [], "pending": [], "review": 0} for d in days}
    receipts = {d: {"bills": []} for d in days}
    for order in finance_orders._shop_orders(client, shop, start, end, None):
        day = tt._day(order["create_time"])
        sales[day]["orders"].append({"id": _id(order["id"]), "status": _id(order.get("status")),
                                     "items": _items(order)})
    for row in client.unsettled_period(shop, since, until):
        _check_currency(row)
        kind = _id(row.get("type"))
        if tiktok_costs.is_advance(kind):
            continue
        day = tt._day(row.get("order_create_time"))
        if kind != "ORDER":
            # No reliable order date for standalone pending adjustments.
            sales[day if day in sales else days[0]]["review"] += 1
            continue
        if day not in sales or row.get("status", "UNSETTLED") != "UNSETTLED":
            raise tt.TikTodayError("Giao dịch chờ quyết toán sai kỳ hoặc sai trạng thái.")
        sales[day]["pending"].append({"id": _id(row.get("id") or row.get("transaction_id")),
                                      "order": _id(row.get("order_id")),
                                      "net": tt._vnd(row.get("est_settlement_amount")),
                                      "revenue": tt._vnd(row.get("est_revenue_amount")), **_pending_components(row)})
    seen, statement_ids = set(), set()
    unresolved = {o["id"] for group in sales.values() for o in group["orders"]
                  if o["status"] not in ("CANCELLED", "UNPAID", "ON_HOLD")}
    unresolved.difference_update(t["order"] for g in sales.values() for t in g["pending"])
    # A February order can settle in March. Keep its real statement date even
    # when the first sync only requests February orders.
    cutoff = int(now.timestamp()) + 1
    # Orders still unpaid after the last window are shown as unmatched; a later sync can be run for them.
    for _ in range(1 + LATE_WINDOWS):
        bills = client.statements(shop, statement_time_ge=since, statement_time_lt=until)["statements"]
        for bill in bills:
            when = int(bill["statement_time"])
            if not since <= when < until or _id(bill["id"]) in statement_ids:
                raise tt.TikTodayError("Sao kê lặp hoặc nằm ngoài khoảng thời gian yêu cầu.")
            statement_ids.add(str(bill["id"]))
            detail = _bill(client, shop, bill, seen)
            receipts.setdefault(tt._day(when), {"bills": []})["bills"].append(detail)
            unresolved.difference_update(t["order"] for t in detail["lines"] if t["type"] == "ORDER")
        if not unresolved or until >= cutoff:
            break
        since, until = until, min(cutoff, until + 31 * 86400)
    return {ORDERS: sales, RECEIPTS: receipts}


def sync(db, ctx, start, end):
    ws = ctx.workspace_id
    days = _days(start, end)
    if len(days) > 31:
        raise HTTPException(422, "Mỗi lần đồng bộ tối đa 31 ngày. Hãy chọn kỳ ngắn hơn.")
    locked = db.scalar(text("SELECT pg_try_advisory_xact_lock(hashtextextended(:scope, 0))"),
                       {"scope": f"finance.tiktok.sync:{ws}"})
    if not locked:
        raise HTTPException(409, "Đang có lần đồng bộ khác. Vui lòng đợi rồi tải lại.")
    shops = _shops(db, ws)
    if not shops or not all(s["linked"] for s in shops.values()):
        raise HTTPException(422, "Cần liên kết đầy đủ các shop đang bật trước khi đồng bộ.")
    now = datetime.now(tt.VN_TZ).replace(microsecond=0)
    snapshots = {}
    try:
        with tt.connect() as client:
            for shop in shops:
                snapshots[shop] = _read(client, shop, days, now)
    except tt.TikTodayError as exc:
        raise HTTPException(422, str(exc)) from None
    except (KeyError, TypeError, ValueError, IndexError, AttributeError, OverflowError, OSError):
        raise HTTPException(422, "TikToday trả dữ liệu chưa đúng cấu trúc. Chưa ghi thay đổi.") from None

    db.expire_all()
    if _shops(db, ws) != shops:
        raise HTTPException(409, "Danh sách shop đã thay đổi. Hãy đồng bộ lại.")
    saved = {(r.kind, r.key): r for r in _rows(db, ws, days)}
    for shop, groups in snapshots.items():
        for kind, group in groups.items():
            for day, payload in group.items():
                key = f"{shop}:{day}"
                row = saved.get((kind, key))
                if row is None:
                    row = FactRow(workspace_id=ws, channel="tiktok", kind=kind, key=key, row_date=date.fromisoformat(day))
                    db.add(row)
                elif kind == RECEIPTS:
                    old = {b["id"]: {t["id"] for t in b["lines"]} for b in row.payload["bills"]}
                    fresh = {b["id"]: {t["id"] for t in b["lines"]} for b in payload["bills"]}
                    if any(k not in fresh or not ids <= fresh[k] for k, ids in old.items()):
                        raise HTTPException(409, "Thiếu sao kê hoặc giao dịch đã nhận trước đó. Giữ nguyên bản cũ.")
                elif not {o["id"] for o in row.payload["orders"]} <= {o["id"] for o in payload["orders"]}:
                    raise HTTPException(409, "Thiếu đơn hàng đã đồng bộ trước đó. Giữ nguyên bản cũ.")
                # Replace the complete day, including when a pending order has disappeared.
                row.payload = {**payload, "shop": shop, "at": now.isoformat()}
    db.flush()
    result = report(db, ws, start, end)
    audit(db, ctx, "tiktok.finance_sync", "tiktok", "", {"from": days[0], "to": days[-1], "shops": len(shops)})
    db.commit()
    return result
