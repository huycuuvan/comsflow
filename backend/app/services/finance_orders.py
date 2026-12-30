"""Read the existing automatic finance source, without fetching customer data."""
from datetime import date, datetime, timedelta, timezone
from uuid import UUID

from fastapi import HTTPException
from sqlalchemy.orm import Session

from ..engines import tiktok, tiktok_orders
from . import finance, tiktok_shops, tiktok_store as store, tiktoday


def report(db: Session, ws: UUID, date_from: str, date_to: str) -> dict:
    today = datetime.now(timezone(timedelta(hours=7))).date()
    start = date.fromisoformat(date_from)
    end = min(date.fromisoformat(date_to), today)
    empty = {"daily": [], "productAnalysis": {"products": [], "trend": []}}
    history = {"dates": [], "detail": []}
    if end < start:
        return tiktok_orders.analyze(empty, history, start, end, today)

    resolver = finance.build_resolver(db, ws)
    current = finance.tiktok_report(db, ws, date_from, end.isoformat(), resolver=resolver, automatic_only=True, synced=True)
    # Only quantities are needed before this period. Avoid running multi-channel P&L twice.
    span = (end - start).days + 1
    since = tiktok_orders.days_before(start, max(span, 90 - span))
    if since < start:
        rows = finance._facts(db, ws, "tiktokRows", since.isoformat(), (start - timedelta(days=1)).isoformat())
        if rows:
            headers = sorted({k for r in rows for k in r.payload})
            sheet = [headers] + [[r.payload.get(h) for h in headers] for r in rows]
            history = tiktok.parse_rows(sheet, resolver)
    return tiktok_orders.analyze(current, history, start, end, today)


def _shop_orders(client, shop_id, start, end, cutoff):
    # Do not reuse the 20-page preview limit. Validate all pages before publishing a total.
    since, until = int(start.timestamp()), int(end.timestamp())
    params = {"page_size": tiktoday.PAGE_SIZE, "sort_field": "create_time", "sort_order": "ASC"}
    seen, tokens, expected = set(), set(), None
    for _ in range(500):
        data = client._call("POST", f"/shop/v1/shops/{shop_id}/orders/search", params=params,
                            json={"create_time_ge": since, "create_time_lt": until})
        data = tiktoday.with_empty_list(data, "orders")
        if not isinstance(data, dict) or not isinstance(data.get("orders"), list):
            raise tiktoday.TikTodayError("TikToday chưa trả danh sách đơn hợp lệ.")
        if data.get("total_count") is not None:
            count = str(data["total_count"])
            if expected is not None and expected != count:
                raise tiktoday.TikTodayError("Số đơn thay đổi khi đọc. Hãy làm mới báo cáo.")
            expected = count
        for order in data["orders"]:
            oid = str(order.get("id") or "")
            created = int(order["create_time"])
            if not oid or oid in seen or not since <= created < until:
                raise tiktoday.TikTodayError("Đơn bị trùng, thiếu mã hoặc lệch kỳ. Hãy làm mới báo cáo.")
            seen.add(oid)
            # Compare today to the same time yesterday, even when the day is still in progress.
            if cutoff is None or created < cutoff or created >= since + 86400:
                yield order
        token = data.get("next_page_token")
        if not token:
            if expected is not None and str(len(seen)) != expected:
                raise tiktoday.TikTodayError("Chưa đọc đủ đơn TikToday. Hãy làm mới báo cáo.")
            return
        if not isinstance(token, str) or token in tokens:
            raise tiktoday.TikTodayError("TikToday lặp trang. Hãy làm mới báo cáo.")
        tokens.add(token)
        params = {**params, "page_token": token}
    raise tiktoday.TikTodayError("Quá 500 trang đơn mỗi shop. Hãy chọn khoảng ngày ngắn hơn.")


def stats(db: Session, ws: UUID, date_from: str, date_to: str):
    now = datetime.now(tiktoday.VN_TZ)
    start = datetime.fromisoformat(date_from).replace(tzinfo=tiktoday.VN_TZ)
    last = min(date.fromisoformat(date_to), now.date())
    if start.date() > last:
        raise HTTPException(422, "Hãy chọn ngày đặt hàng từ hôm nay trở về trước.")
    # Freeze the upper bound so incoming orders cannot shift later pages during a long read.
    end = (now + timedelta(seconds=1) if last == now.date() else
           datetime.combine(last + timedelta(days=1), datetime.min.time(), tzinfo=tiktoday.VN_TZ))
    compare = start.date() == last and start.date() > date.min
    since = start - timedelta(days=1) if compare else start
    cutoff = int((now - timedelta(days=1)).timestamp()) + 1 if compare and last == now.date() else None
    active = tiktok_shops.active(db, ws)
    linked = [s for s in active if s["linked"]]
    result = {"shops": [{"id": s["shop_id"], "name": s["name"]} for s in linked],
              "disconnected": len(active) - len(linked), "at": now.strftime("%H:%M"),
              "compare": compare, "today": last == now.date()}
    if not linked:
        return {**result, "products": [], "orders": [], "excluded": {}}
    if store.has_data(db, ws):
        return {**result, **_saved_stats(db, ws, linked, date_from, last.isoformat(), since.date().isoformat(), cutoff)}
    try:
        with tiktoday.connect() as client:
            shops = [{"id": s["shop_id"], "start": date_from,
                      "orders": _shop_orders(client, s["shop_id"], since, end, cutoff)} for s in linked]
            # Consume each page while the client is open, without retaining raw buyer data for the period.
            stats = tiktok_orders.placed_orders(shops, tiktok_shops.product_codes(db, ws), finance.build_resolver(db, ws))
            return {**result, **stats}
    except (ValueError, TypeError, KeyError, AttributeError, OverflowError):
        raise HTTPException(422, "Dữ liệu đơn TikToday không hợp lệ. Hãy kiểm tra nguồn và thử lại.") from None


def _saved_stats(db: Session, ws: UUID, linked: list[dict], first: str, last: str, since: str, cutoff: int | None) -> dict:
    """The same statistics from the synced days. A period with a day never read shows no total at all."""
    ids = [s["shop_id"] for s in linked]
    end, last = last, store.read_through(db, ws, ids, (store.ORDERS,), first, last)
    require_synced(db, ws, ids, first, last)
    compare = since != first and not store.missing_days(db, ws, ids, store.ORDERS, since, since)
    start = since if compare else first
    shops = [{"id": sid, "start": first,
              "orders": store.api_orders(db, ws, sid, start, last, cutoff=cutoff if compare else None)} for sid in ids]
    stats = tiktok_orders.placed_orders(shops, tiktok_shops.product_codes(db, ws), finance.build_resolver(db, ws))
    read_at = store.oldest_read(db, ws, ids, store.ORDERS, first, last)
    return {**stats, "compare": compare, "at": read_at.astimezone(tiktoday.VN_TZ).strftime("%H:%M %d/%m"), "saved": True,
            **({"through": last} if last != end else {})}


def require_synced(db: Session, ws: UUID, shop_ids: list[str], first: str, last: str) -> None:
    missing = store.missing_days(db, ws, shop_ids, store.ORDERS, first, last)
    if missing:
        shown = ", ".join(date.fromisoformat(d).strftime("%d/%m") for d in missing[:3])
        raise HTTPException(422, f"Còn {len(missing)} ngày chưa đồng bộ ({shown}{'…' if len(missing) > 3 else ''}). "
                                 "Bấm Đồng bộ đơn hàng để lấy dữ liệu của kỳ này.")
