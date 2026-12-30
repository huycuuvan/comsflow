"""Settlement sync with TikToday: read orders and statements, save them, report from what is saved.

``sync`` reads a short period at once and saves all enabled shops together or none. Long periods go through the queue
(``tiktok_queue``), which reads one shop and one day at a time with the same readers."""
from datetime import date, datetime, timedelta

from fastapi import HTTPException
from sqlalchemy import select, text

from ..core.deps import audit
from ..engines import tiktok_costs, tiktok_sync, tiktok_dashboard
from ..engines.common import date_range
from ..models import FactRow
from . import finance_orders, tiktok_sales, tiktok_shops, tiktok_store as store, tiktoday as tt

# 31-day windows read past the period to find late settlements; every statement costs one API call.
LATE_WINDOWS = 2


def _days(start, end):
    today = datetime.now(tt.VN_TZ).date().isoformat()
    if start > today:
        raise HTTPException(422, "Hãy chọn ngày từ hôm nay trở về trước.")
    return date_range(start, min(end, today))


def _shops(db, ws):
    return {s["shop_id"]: s for s in tiktok_shops.active(db, ws)}


def active_shops(db, ws):
    return list(_shops(db, ws))


def report(db, ws, start, end, *, detail=False):
    if detail and start != end:
        raise HTTPException(422, "Chọn một ngày để xem từng đơn.")
    days = _days(start, end)
    shops = _shops(db, ws)
    sales, receipts = store.snapshots(db, ws, days, shops)
    data = _summary(days, shops, sales, receipts, detail)
    return {**data, "from": days[0], "to": days[-1], "linked": all(s["linked"] for s in shops.values())}


def settlement(db, ws, start, end):
    """Saved statements of the period and what its orders still await, read from the database only. Days never
    synced are counted, not fetched."""
    days = _days(start, end)
    first, last = days[0], days[-1]
    shops = []
    for shop, s in _shops(db, ws).items():
        missing = store.missing_days(db, ws, [shop], store.BILLS, first, last)
        read = store.oldest_read(db, ws, [shop], store.BILLS, first, last)
        count, amount = store.pending_totals(db, ws, shop, first, last)
        shops.append({"id": shop, "name": s["name"], "statements": store.statement_list(db, ws, shop, first, last),
                      "pending": {"count": count, "settlement": amount}, "missing_days": len(missing),
                      "days": len(days), "synced_at": read.isoformat() if read else None})
    return {"shops": shops, "from": first, "to": last}


def orders_page(db, ws, start, end, **options):
    days = _days(start, end)
    shops = _shops(db, ws)
    result = store.order_page(db, ws, shops, days[0], days[-1], **options)
    return {**result, "shops": [{"id": sid, "name": s["name"]} for sid, s in shops.items()]}


def _summary(days, shops, sales, receipts, detail):
    try:
        return tiktok_sync.summary(days, {k: s["name"] for k, s in shops.items()}, sales, receipts, detail)
    except ValueError as exc:
        raise HTTPException(409, str(exc)) from None


def dashboard(db, ws, start, end, resolver, assumptions):
    # A period is read wholly from one source: synced days and file rows are never spliced together.
    if not store.has_data(db, ws):
        return None
    days = date_range(start, min(end, datetime.now(tt.VN_TZ).date().isoformat()))
    shops = _shops(db, ws)
    # Whether every day has been read is checked before loading anything: a period with a gap shows no total, and
    # loading every later statement just to find that out takes seconds (the previous month, on most screens).
    read = {kind: store.read_days(db, ws, shops, kind, days[0], days[-1]) if days else {} for kind in (store.ORDERS, store.BILLS)}
    complete = bool(days) and all(len(found) == len(days) * len(shops) for found in read.values())
    # A period that was never synced keeps using its imported file, when it has one.
    if not read[store.ORDERS] and db.scalar(select(FactRow.id).where(
            FactRow.workspace_id == ws, FactRow.kind == "tiktokRows",
            FactRow.row_date >= date.fromisoformat(start), FactRow.row_date <= date.fromisoformat(end)).limit(1)):
        return None
    if complete:
        sales, receipts = store.snapshots(db, ws, days, shops)
        summary = _summary(days, shops, sales, receipts, True)
    else:
        sales, receipts, summary = {}, {}, {"total": None, "missing": True, "latest": None}
    return tiktok_dashboard.parse(summary, sales, receipts, resolver, assumptions,
                                  tiktok_shops.product_codes(db, ws), all(s["linked"] for s in shops.values()))


def _pending_components(tx):
    if tx.get("est_fee_tax_amount") is None:
        return {}
    data = {**tx, **{key: tx.get("est_" + key) for key in
                     ("revenue_amount", "settlement_amount", "fee_tax_amount", "shipping_cost_amount", "adjustment_amount")}}
    row = tt.operating_transactions({"transactions": [data]})[0][0]
    return {"net": tt._vnd(row["settlement"]), **store.components(row)}


def _id(value):
    if isinstance(value, bool) or not isinstance(value, (str, int)) or not str(value).strip():
        raise tt.TikTodayError("Thiếu mã đơn, giao dịch hoặc sao kê. Chưa lưu kỳ này.")
    return str(value)


def _check_currency(row):
    # TikTok names the currency on statements and estimates only; a statement's transactions carry no such field.
    if row.get("currency") not in (None, "VND"):
        raise tt.TikTodayError("Chưa xác nhận được đơn vị VND trên từng giao dịch và sao kê.")


def _bill(client, shop, statement, seen):
    if statement.get("currency") != "VND":
        raise tt.TikTodayError("Sao kê không ghi đơn vị VND. Chưa lưu kỳ này.")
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
                      "label": row["adjustmentLabel"], "row": row, **store.components(row)})
        operating.append(row)
    result = tiktok_costs.statement(operating)
    net = sum(t["net"] for t in lines)
    if "Đơn chưa khớp số tiền" in result["unknown"] or result.get("net", net) != net:
        raise tt.TikTodayError(f"Sao kê {sid} có đơn lệch doanh thu, phí hoặc điều chỉnh.")
    header = {column: int(round(tt._num(statement.get(field)))) for column, field in (
        ("fee_amount", "fee_amount"), ("revenue_amount", "revenue_amount"),
        ("shipping_amount", "shipping_cost_amount"), ("adjustment_amount", "adjustment_amount"))}
    return {"id": sid, "source": source, "net": net, "lines": lines, "count": len(raw), "statement": statement,
            "payment": statement.get("payment_status") or "", "header": header,
            "revenue": sum(t["revenue"] for t in lines),
            "review": len(result["unknown"]) + len(result.get("audit", {}).get("review", []))}


def read_orders(client, shop, days, now):
    """Orders placed on ``days`` (consecutive) and the estimates still open for them."""
    start = datetime.fromisoformat(days[0]).replace(tzinfo=tt.VN_TZ)
    end = min(now + timedelta(seconds=1), start + timedelta(days=len(days)))
    sales = {d: {"orders": [], "pending": [], "review": 0} for d in days}
    for order in finance_orders._shop_orders(client, shop, start, end, None):
        sales[tt._day(order["create_time"])]["orders"].append(store.order_record(order))
    for row in client.unsettled_period(shop, int(start.timestamp()), int(end.timestamp())):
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
    return sales


def read_bills(client, shop, since, until, seen, statement_ids):
    """Statements issued in [since, until), with their transactions, by statement day."""
    out = {}
    for bill in client.statements(shop, statement_time_ge=since, statement_time_lt=until)["statements"]:
        when = int(bill["statement_time"])
        if not since <= when < until or _id(bill["id"]) in statement_ids:
            raise tt.TikTodayError("Sao kê lặp hoặc nằm ngoài khoảng thời gian yêu cầu.")
        statement_ids.add(str(bill["id"]))
        out.setdefault(tt._day(when), []).append(_bill(client, shop, bill, seen))
    return out


def sync_payouts(db, ctx, start, end):
    """Read the statements paid in a period and record their transfers. Only statement lists are read, so it costs a
    call or two per shop and month; orders and transactions are not read again."""
    ws = ctx.workspace_id
    days = _days(start, end)
    if len(days) > 366:
        raise HTTPException(422, "Mỗi lần lấy tối đa 1 năm. Hãy chọn kỳ ngắn hơn.")
    shops = linked_shops(db, ws)
    # A statement is paid within a day of being issued: start a little early to catch those paid on the first days.
    first = datetime.fromisoformat(days[0]).replace(tzinfo=tt.VN_TZ) - timedelta(days=3)
    last = datetime.fromisoformat(days[-1]).replace(tzinfo=tt.VN_TZ) + timedelta(days=1)
    found = {}
    try:
        with tt.connect() as client:
            for shop in shops:
                found[shop], since = [], first
                while since < last:
                    until = min(since + timedelta(days=31), last)
                    found[shop] += client.statements(shop, statement_time_ge=int(since.timestamp()),
                                                     statement_time_lt=int(until.timestamp()))["statements"]
                    since = until
        count = sum(store.save_payments(db, ws, shop, rows) for shop, rows in found.items())
    except tt.TikTodayError as exc:
        raise HTTPException(422, str(exc)) from None
    except (KeyError, TypeError, ValueError, OverflowError, OSError):
        raise HTTPException(422, "TikToday trả dữ liệu chưa đúng cấu trúc. Chưa ghi thay đổi.") from None
    audit(db, ctx, "finance.tiktok.payouts", "tiktok_payment", f"{days[0]}..{days[-1]}", {"statements": count})
    db.commit()
    return {"statements": count}


def _read(client, shop, days, now):
    start = datetime.fromisoformat(days[0]).replace(tzinfo=tt.VN_TZ)
    end = min(now + timedelta(seconds=1), start + timedelta(days=len(days)))
    since, until = int(start.timestamp()), int(end.timestamp())
    sales = read_orders(client, shop, days, now)
    receipts = {d: [] for d in days}
    seen, statement_ids = set(), set()
    unresolved = {o["order_id"] for group in sales.values() for o in group["orders"]
                  if o["status"] not in store.UNPAYABLE}
    unresolved.difference_update(t["order"] for g in sales.values() for t in g["pending"])
    # A February order can settle in March. Keep its real statement date even
    # when the first sync only requests February orders.
    cutoff = int(now.timestamp()) + 1
    # Orders still unpaid after the last window are shown as unmatched; a later sync can be run for them.
    for _ in range(1 + LATE_WINDOWS):
        for day, bills in read_bills(client, shop, since, until, seen, statement_ids).items():
            receipts.setdefault(day, []).extend(bills)
            unresolved.difference_update(t["order"] for b in bills for t in b["lines"] if t["type"] == "ORDER")
        if not unresolved or until >= cutoff:
            break
        since, until = until, min(cutoff, until + 31 * 86400)
    return sales, receipts


def lock(db, ws):
    """One writer of a workspace's TikTok data at a time."""
    if not db.scalar(text("SELECT pg_try_advisory_xact_lock(hashtextextended(:scope, 0))"),
                     {"scope": f"finance.tiktok.sync:{ws}"}):
        raise HTTPException(409, "Đang có lần đồng bộ khác. Vui lòng đợi rồi tải lại.")


def linked_shops(db, ws):
    shops = _shops(db, ws)
    if not shops or not all(s["linked"] for s in shops.values()):
        raise HTTPException(422, "Cần liên kết đầy đủ các shop đang bật trước khi đồng bộ.")
    return shops


def sync(db, ctx, start, end):
    ws = ctx.workspace_id
    days = _days(start, end)
    if len(days) > 31:
        raise HTTPException(422, "Mỗi lần đồng bộ tối đa 31 ngày. Hãy chọn kỳ ngắn hơn.")
    lock(db, ws)
    shops = linked_shops(db, ws)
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
    for shop, (sales, receipts) in snapshots.items():
        for day, block in sales.items():
            store.save_orders(db, ws, shop, day, block, now)
            tiktok_sales.write_saved_day(db, ws, shop, day, now, ctx.user.id)
        for day, bills in receipts.items():
            store.save_bills(db, ws, shop, day, bills, now)
    db.flush()
    result = report(db, ws, start, end)
    audit(db, ctx, "tiktok.finance_sync", "tiktok", "", {"from": days[0], "to": days[-1], "shops": len(shops)})
    db.commit()
    return result
