"""TikTok data kept in the database: save one day, and hand it back in the shapes the report engines already read.

The formulas never see a table. Orders come back looking like TikToday orders, statements like the sync snapshots, so a
saved day and a day read live give the same numbers."""
from __future__ import annotations

import hashlib
import hmac
from datetime import date, datetime, timedelta
from uuid import UUID

from fastapi import HTTPException
from pydantic_core import from_json
from sqlalchemy import Text, and_, case, cast, delete, exists, func, insert, or_, select, text
from sqlalchemy.dialects.postgresql import insert as upsert
from sqlalchemy.orm import Session

from ..core.config import get_settings
from ..engines.common import date_range
from ..engines.tiktok_orders import _province
from ..models_tiktok import (TikTokOrder, TikTokOrderItem, TikTokPending, TikTokStatement, TikTokSyncDay,
                             TikTokDaily, TikTokPayment, TikTokTransaction)
from . import tiktoday as tt

ORDERS, BILLS = "orders", "bills"
# Order states that will never be paid, so nothing more is expected for them.
UNPAYABLE = ("CANCELLED", "UNPAID", "ON_HOLD")
# How long after a day ends it can still change: deliveries and returns for orders, late statements for bills.
SETTLES_AFTER = {"orders": timedelta(days=15), "bills": timedelta(days=2)}
_NO_BUYER = {"unknown", "null", "none", "-", "masked", "anonymous"}


def _whole(value) -> int | None:
    try:
        return tt._vnd(value) if value not in (None, "") else None
    except tt.TikTodayError:
        return None


def _money(value) -> int:
    return int(round(value or 0))


def _text(value, size: int) -> str:
    return str(value or "")[:size]


def _identifier(value) -> str:
    if isinstance(value, bool) or not isinstance(value, (str, int)) or not str(value).strip():
        raise tt.TikTodayError("Thiếu mã đơn, giao dịch hoặc sao kê. Chưa lưu kỳ này.")
    return str(value)


def buyer_key(user_id) -> str:
    """A repeat buyer can be recognised without keeping who it is."""
    buyer = str(user_id or "").strip()
    if not buyer.strip("0") or "*" in buyer or buyer.lower() in _NO_BUYER:
        return ""
    return hmac.new(get_settings().jwt_secret.encode(), b"tiktok-buyer:" + buyer.encode(), hashlib.sha256).hexdigest()


def order_record(order: dict) -> dict:
    """The fields of one TikToday order that are kept. Quantities of items still being sold must be valid."""
    seen, items = set(), []
    for item in order.get("line_items") or []:
        item_id = ""
        if item.get("id") is not None:
            item_id = _identifier(item["id"])
        cancelled = item.get("display_status") == "CANCELLED"
        if item_id and not cancelled:
            if item_id in seen:
                raise tt.TikTodayError("Trùng dòng sản phẩm trong đơn. Chưa lưu kỳ này.")
            seen.add(item_id)
        if not cancelled and tt._vnd(item.get("quantity", 1)) < 1:
            raise tt.TikTodayError("Số lượng sản phẩm không hợp lệ.")
        price = item.get("sale_price")
        if not cancelled and price not in (None, ""):
            tt._vnd(price)
        image, product_image = item.get("sku_image"), item.get("product_image")
        items.append({
            "item_id": _text(item_id, 64), "product_id": _text(item.get("product_id"), 32),
            "product_name": _text(item.get("product_name"), 300), "sku_id": _text(item.get("sku_id"), 64),
            "sku_name": _text(item.get("sku_name"), 500), "seller_sku": _text(item.get("seller_sku"), 100),
            "quantity": _whole(item.get("quantity")), "sale_price": _whole(price),
            "return_quantity": _whole(item.get("return_quantity")),
            "display_status": _text(item.get("display_status"), 60), "package_status": _text(item.get("package_status"), 60),
            "return_status": _text(item.get("return_status"), 60), "refund_status": _text(item.get("refund_status"), 60),
            "line_status": _text(item.get("status"), 60),
            "sku_image": image if isinstance(image, str) and image.startswith("https://") else "",
            "product_image": product_image if isinstance(product_image, str) and product_image.startswith("https://") else "",
            "shipping_provider": _text(item.get("shipping_provider_name"), 200),
            "cancel_reason": _text(item.get("cancel_reason"), 500), "cancel_user": _text(item.get("cancel_user"), 40)})
    created = int(order["create_time"])
    return {"order_id": _identifier(order["id"]), "create_time": created, "status": _text(_identifier(order.get("status")), 40),
            "cancel_time": int(order.get("cancel_time") or 0), "delivery_time": int(order.get("delivery_time") or 0),
            "collection_time": int(order.get("collection_time") or 0),
            "shipping_provider": _text(order.get("shipping_provider"), 200),
            "cancel_reason": _text(order.get("cancel_reason"), 500),
            "cancel_initiator": _text(order.get("cancellation_initiator"), 40),
            "province": _province(order)[1] or "", "buyer_key": buyer_key(order.get("user_id")), "items": items}


def components(row: dict) -> dict:
    """Signed financial parts of an operating transaction, as the report reads them."""
    fees: dict[str, int] = {}
    for part in row["fees"]:
        fees[part["name"]] = fees.get(part["name"], 0) + part["amount"]
    remainder = tt._vnd(row["fee"]) - sum(fees.values())
    if remainder:
        fees["Phí và thuế chưa tách"] = remainder
    return {"fees": fees, "shipping": tt._vnd(row["shipping"]), "shippingParts": row["shippingParts"],
            "adjustment": tt._vnd(row["adjustment"]), "embeddedAds": sum(row["adsParts"].values())}


# ---------------------------------------------------------------- saving one day (the caller commits)

def _mark(db: Session, ws: UUID, shop: str, kind: str, day: date, at: datetime, review: int = 0) -> None:
    db.execute(upsert(TikTokSyncDay).values(workspace_id=ws, shop_id=shop, kind=kind, day=day, synced_at=at, review=review)
               .on_conflict_do_update(index_elements=["workspace_id", "shop_id", "kind", "day"],
                                      set_={"synced_at": at, "review": review}))


def save_orders(db: Session, ws: UUID, shop: str, day: str, block: dict, at: datetime) -> None:
    """Replace one order day: its orders, their items and the estimates still open."""
    on = date.fromisoformat(day)
    scope = (TikTokOrder.workspace_id == ws, TikTokOrder.shop_id == shop, TikTokOrder.order_day == on)
    known = set(db.scalars(select(TikTokOrder.order_id).where(*scope)))
    if not known <= {o["order_id"] for o in block["orders"]}:
        raise HTTPException(409, "Thiếu đơn hàng đã đồng bộ trước đó. Giữ nguyên bản cũ.")
    db.execute(delete(TikTokOrder).where(*scope))
    db.execute(delete(TikTokPending).where(TikTokPending.workspace_id == ws, TikTokPending.shop_id == shop,
                                           TikTokPending.order_day == on))
    owner = {"workspace_id": ws, "shop_id": shop}
    orders = [{**{k: v for k, v in o.items() if k != "items"}, **owner, "order_day": on} for o in block["orders"]]
    items = [{**item, **owner, "order_id": o["order_id"], "line_no": n}
             for o in block["orders"] for n, item in enumerate(o["items"])]
    pending = [{**owner, "order_day": on, "transaction_id": p["id"], "order_id": p["order"], "net": p["net"],
                "revenue": p["revenue"],
                "components": {k: p[k] for k in ("fees", "shipping", "shippingParts", "adjustment", "embeddedAds")}
                if "fees" in p else None} for p in block["pending"]]
    for model, rows in ((TikTokOrder, orders), (TikTokOrderItem, items), (TikTokPending, pending)):
        if rows:
            db.execute(insert(model), rows)
    _mark(db, ws, shop, ORDERS, on, at, block["review"])
    drop_daily(db, ws, {on})


def save_bills(db: Session, ws: UUID, shop: str, day: str, bills: list[dict], at: datetime) -> None:
    """Replace one statement day. A statement or transaction seen before must still be there."""
    on = date.fromisoformat(day)
    scope = (TikTokTransaction.workspace_id == ws, TikTokTransaction.shop_id == shop, TikTokTransaction.statement_day == on)
    known_tx = set(db.execute(select(TikTokTransaction.statement_id, TikTokTransaction.transaction_id).where(*scope)))
    heads = (TikTokStatement.workspace_id == ws, TikTokStatement.shop_id == shop, TikTokStatement.statement_day == on)
    known = set(db.scalars(select(TikTokStatement.statement_id).where(*heads)))
    fresh_tx = {(b["id"], t["id"]) for b in bills for t in b["lines"]}
    # The order days whose money this statement day touches, before and after it is replaced.
    touched = set(db.scalars(select(TikTokTransaction.order_id).where(*scope))) | \
        {_text(t["order"], 64) for b in bills for t in b["lines"]}
    if not known <= {b["id"] for b in bills} or not known_tx <= fresh_tx:
        raise HTTPException(409, "Thiếu sao kê hoặc giao dịch đã nhận trước đó. Giữ nguyên bản cũ.")
    db.execute(delete(TikTokTransaction).where(*scope))
    db.execute(delete(TikTokStatement).where(*heads))
    owner = {"workspace_id": ws, "shop_id": shop}
    statements = [{**owner, "statement_id": b["id"], "statement_day": on, "settlement": b["source"],
                   "payment_status": _text(b["payment"], 40), "tx_count": b["count"], "net": b["net"],
                   "revenue": b["revenue"], "review": b["review"], **b.get("header", {})} for b in bills]
    lines, position = [], 0
    for b in bills:
        for t in b["lines"]:
            row, position = t["row"], position + 1
            lines.append({**owner, "transaction_id": t["id"], "statement_id": b["id"], "statement_day": on,
                          "position": position, "order_id": _text(t["order"], 64),
                          "order_day": date.fromisoformat(row["date"]) if row["date"] else None,
                          "type": _text(t["type"], 80), "label": row["adjustmentLabel"],
                          "settlement": t["net"], "revenue": _money(row["revenue"]), "shipping": _money(row["shipping"]),
                          "adjustment": _money(row["adjustment"]), "fee": _money(row["fee"]),
                          "seller_discount": _money(row["seller_discount"]), "fees": row["fees"],
                          "shipping_parts": row["shippingParts"], "ads_parts": row["adsParts"]})
    for model, rows in ((TikTokStatement, statements), (TikTokTransaction, lines)):
        if rows:
            db.execute(insert(model), rows)
    save_payments(db, ws, shop, [b["statement"] for b in bills if "statement" in b])
    _mark(db, ws, shop, BILLS, on, at)
    days = set(db.scalars(select(TikTokOrder.order_day).where(
        TikTokOrder.workspace_id == ws, TikTokOrder.shop_id == shop, TikTokOrder.order_id.in_(touched)).distinct()))
    drop_daily(db, ws, days | {on})


def save_payments(db: Session, ws: UUID, shop: str, statements: list[dict]) -> int:
    """Record the transfer of each statement as TikTok reports it now; a later read updates it."""
    rows = [{"workspace_id": ws, "shop_id": shop, "statement_id": _text(s["id"], 32), "payment_id": _text(s.get("payment_id"), 64),
             "status": _text(s.get("payment_status"), 40), "amount": _money(tt._num(s.get("settlement_amount"))),
             "paid_day": date.fromisoformat(tt._day(s["payment_time"])) if s.get("payment_time") else None}
            for s in statements]
    if rows:
        made = upsert(TikTokPayment).values(rows)
        db.execute(made.on_conflict_do_update(index_elements=["workspace_id", "shop_id", "statement_id"],
                                              set_={c: made.excluded[c] for c in ("payment_id", "status", "amount", "paid_day")}))
    return len(rows)


def payouts(db: Session, ws: UUID, first: date, last: date) -> list[dict]:
    """One row per transfer paid in [first, last]: all the statements TikTok paid together, added up."""
    P = TikTokPayment
    day = func.max(P.paid_day)
    q = (select(P.shop_id, P.payment_id, day.label("day"), func.sum(P.amount).label("amount"), func.count().label("statements"))
         .where(P.workspace_id == ws, P.payment_id != "", P.status != "ACCUMULATING")
         .group_by(P.shop_id, P.payment_id).having(day >= first, day <= last).order_by(day, P.payment_id))
    return [{"shop": r.shop_id, "id": r.payment_id, "day": r.day, "amount": int(r.amount), "statements": r.statements}
            for r in db.execute(q) if r.amount > 0]


# ---------------------------------------------------------------- what has been read

def has_data(db: Session, ws: UUID) -> bool:
    return bool(db.scalar(select(exists().where(TikTokSyncDay.workspace_id == ws, TikTokSyncDay.kind == ORDERS))))


def read_days(db: Session, ws: UUID, shops, kind: str, first: str, last: str | None = None) -> dict:
    """(shop, day) -> the saved mark."""
    q = select(TikTokSyncDay).where(TikTokSyncDay.workspace_id == ws, TikTokSyncDay.shop_id.in_(list(shops)),
                                    TikTokSyncDay.kind == kind, TikTokSyncDay.day >= date.fromisoformat(first))
    if last:
        q = q.where(TikTokSyncDay.day <= date.fromisoformat(last))
    return {(r.shop_id, r.day.isoformat()): r for r in db.scalars(q)}


def missing_days(db: Session, ws: UUID, shops, kind: str, first: str, last: str) -> list[str]:
    done = read_days(db, ws, shops, kind, first, last)
    return [day for day in date_range(first, last) if any((shop, day) not in done for shop in shops)]


# A period may end with this many of the latest days (today included) not synced yet and still show its figures.
RECENT_DAYS = 3


def read_through(db: Session, ws: UUID, shops, kinds, first: str, last: str) -> str:
    """The day a report of [first, last] can be given up to: ``last`` itself, or the day before the latest days that are
    not synced yet. An older day, or a gap inside the period, leaves ``last`` as it is, so no total is shown for it."""
    today = datetime.now(tt.VN_TZ).date()
    upto = min(last, today.isoformat())
    shops = list(shops)
    if first > upto or not shops:
        return last
    days = date_range(first, upto)
    missing = {day for kind in kinds for day in missing_days(db, ws, shops, kind, days[0], days[-1])}
    if not missing:
        return last
    cut = days.index(min(missing))
    if cut == 0 or days[cut] < (today - timedelta(days=RECENT_DAYS - 1)).isoformat() or set(days[cut:]) != missing:
        return last
    return days[cut - 1]


def open_orders(db: Session, ws: UUID, shop: str, first: str, last: str) -> int:
    """Orders that should still be paid and have neither a statement nor an estimate."""
    paid = exists().where(TikTokTransaction.workspace_id == ws, TikTokTransaction.shop_id == shop,
                          TikTokTransaction.order_id == TikTokOrder.order_id, TikTokTransaction.type == "ORDER")
    waiting = exists().where(TikTokPending.workspace_id == ws, TikTokPending.shop_id == shop,
                             TikTokPending.order_id == TikTokOrder.order_id)
    return db.scalar(select(func.count()).select_from(TikTokOrder).where(
        TikTokOrder.workspace_id == ws, TikTokOrder.shop_id == shop, TikTokOrder.order_day >= date.fromisoformat(first),
        TikTokOrder.order_day <= date.fromisoformat(last), TikTokOrder.status.notin_(UNPAYABLE), ~paid, ~waiting))


def final_days(db: Session, ws: UUID, shop: str, first: str, last: str) -> dict[str, set[str]]:
    """Days that do not need reading again: read after they stopped changing and, for orders, nothing left unsettled."""
    out: dict[str, set[str]] = {ORDERS: set(), BILLS: set()}
    paid = exists().where(TikTokTransaction.workspace_id == ws, TikTokTransaction.shop_id == shop,
                          TikTokTransaction.order_id == TikTokOrder.order_id, TikTokTransaction.type == "ORDER")
    unsettled = {d.isoformat() for d in db.scalars(select(TikTokOrder.order_day).where(
        TikTokOrder.workspace_id == ws, TikTokOrder.shop_id == shop, TikTokOrder.order_day >= date.fromisoformat(first),
        TikTokOrder.order_day <= date.fromisoformat(last), TikTokOrder.status.notin_(UNPAYABLE), ~paid).distinct())}
    for kind in (ORDERS, BILLS):
        for (_, day), mark in read_days(db, ws, [shop], kind, first, last).items():
            ended = datetime.fromisoformat(day).replace(tzinfo=tt.VN_TZ) + timedelta(days=1)
            if mark.synced_at >= ended + SETTLES_AFTER[kind] and not (kind == ORDERS and day in unsettled):
                out[kind].add(day)
    return out


# ---------------------------------------------------------------- snapshots for the settlement report

def _stamp(mark) -> str:
    return mark.synced_at.astimezone(tt.VN_TZ).isoformat()


# A busy month is tens of thousands of transactions: fetch the columns the report reads and nothing else, and decode the
# JSON ones with pydantic's parser, which is several times faster than the driver's.
def _transaction_columns():
    T = TikTokTransaction
    return (T.shop_id, T.statement_id, T.transaction_id, T.order_id, T.type, T.label, T.settlement, T.revenue, T.fee,
            T.shipping, T.adjustment, cast(T.fees, Text).label("fees"), cast(T.shipping_parts, Text).label("shipping_parts"),
            cast(T.ads_parts, Text).label("ads_parts"))


def _line(row) -> dict:
    return {"id": row.transaction_id, "order": row.order_id, "type": row.type, "net": row.settlement,
            "revenue": row.revenue if row.type == "ORDER" else 0, "label": row.label,
            **components({"fees": from_json(row.fees), "fee": row.fee, "shipping": row.shipping,
                          "shippingParts": from_json(row.shipping_parts), "adjustment": row.adjustment,
                          "adsParts": from_json(row.ads_parts)})}


def _items(rows) -> list[dict]:
    return [{"pid": i.product_id, "product": i.product_name, "sku": i.sku_name, "code": i.seller_sku,
             "qty": 1 if i.quantity is None else i.quantity, "price": i.sale_price}
            for i in rows if i.display_status != "CANCELLED"]


def _order_items(db: Session, ws: UUID, shops, first: date, last: date, columns=None) -> dict:
    found = db.connection().execute(select(*(columns or TikTokOrderItem.__table__.c)).join(
        TikTokOrder, (TikTokOrder.workspace_id == TikTokOrderItem.workspace_id) &
        (TikTokOrder.shop_id == TikTokOrderItem.shop_id) & (TikTokOrder.order_id == TikTokOrderItem.order_id))
        .where(TikTokOrder.workspace_id == ws, TikTokOrder.shop_id.in_(list(shops)),
               TikTokOrder.order_day >= first, TikTokOrder.order_day <= last)
        .order_by(TikTokOrderItem.order_id, TikTokOrderItem.line_no))
    out: dict = {}
    for row in found:
        out.setdefault((row.shop_id, row.order_id), []).append(row)
    return out


def _fill_sales(db: Session, ws: UUID, ids: list, first: date, last: date, sales: dict) -> None:
    """Put the orders placed in [first, last] and their open estimates into the day blocks."""
    I = TikTokOrderItem
    items = _order_items(db, ws, ids, first, last, (I.shop_id, I.order_id, I.product_id, I.product_name, I.sku_name,
                                                    I.seller_sku, I.quantity, I.sale_price, I.display_status))
    orders = db.connection().execute(select(TikTokOrder.shop_id, TikTokOrder.order_id, TikTokOrder.order_day, TikTokOrder.status)
                        .where(TikTokOrder.workspace_id == ws, TikTokOrder.shop_id.in_(ids),
                               TikTokOrder.order_day >= first, TikTokOrder.order_day <= last)
                        .order_by(TikTokOrder.create_time, TikTokOrder.order_id))
    for row in orders:
        block = sales.get((row.shop_id, row.order_day.isoformat()))
        if block is not None:
            block["orders"].append({"id": row.order_id, "status": row.status,
                                    "items": _items(items.get((row.shop_id, row.order_id), []))})
    pending = db.execute(select(TikTokPending.__table__).where(
        TikTokPending.workspace_id == ws, TikTokPending.shop_id.in_(ids), TikTokPending.order_day >= first,
        TikTokPending.order_day <= last).order_by(TikTokPending.transaction_id))
    for row in pending:
        block = sales.get((row.shop_id, row.order_day.isoformat()))
        if block is not None:
            block["pending"].append({"id": row.transaction_id, "order": row.order_id, "net": row.net,
                                     "revenue": row.revenue, **(row.components or {})})


def lock_daily(db: Session, ws: UUID) -> None:
    """Held while a day's figures are worked out and while new data drops them, so none is kept from old data."""
    db.execute(text("SELECT pg_advisory_xact_lock(hashtextextended(:scope, 0))"), {"scope": f"tt-daily:{ws}"})


def drop_daily(db: Session, ws: UUID, days) -> None:
    """Forget the figures of the order days whose data changed; they are worked out again when next needed."""
    if days:
        lock_daily(db, ws)
        db.execute(delete(TikTokDaily).where(TikTokDaily.workspace_id == ws, TikTokDaily.day.in_(list(days))))


def day_snapshot(db: Session, ws: UUID, day: str, shops) -> tuple[dict, dict]:
    """``snapshots`` of one order day, with only the statement lines that concern its orders."""
    on = date.fromisoformat(day)
    ids = list(shops)
    sales = {key: {"orders": [], "pending": [], "review": mark.review, "at": _stamp(mark), "shop": key[0]}
             for key, mark in read_days(db, ws, ids, ORDERS, day, day).items()}
    marks = read_days(db, ws, ids, BILLS, day)
    receipts = {key: {"bills": [], "at": _stamp(mark), "shop": key[0]} for key, mark in marks.items() if key[1] == day}
    _fill_sales(db, ws, ids, on, on, sales)

    O, T = TikTokOrder, TikTokTransaction
    lines = db.connection().execute(select(*_transaction_columns(), T.statement_day).join(
        O, (O.workspace_id == T.workspace_id) & (O.shop_id == T.shop_id) & (O.order_id == T.order_id))
        .where(T.workspace_id == ws, T.shop_id.in_(ids), O.order_day == on)
        .order_by(T.statement_day, T.position)).all()
    wanted = {(row.shop_id, row.statement_id) for row in lines}
    heads = db.execute(select(TikTokStatement.__table__).where(
        TikTokStatement.workspace_id == ws, TikTokStatement.shop_id.in_(ids),
        TikTokStatement.statement_id.in_({sid for _, sid in wanted}))
        .order_by(TikTokStatement.statement_day, TikTokStatement.statement_id))
    bills = {}
    for row in heads:
        if (row.shop_id, row.statement_id) not in wanted:
            continue
        key = row.shop_id, row.statement_day.isoformat()
        block = receipts.setdefault(key, {"bills": [], "at": _stamp(marks[key]) if key in marks else "", "shop": key[0]})
        # What the statement leaves to check is asked for the whole period, not per order day.
        bill = {"id": row.statement_id, "source": row.settlement, "net": row.net, "lines": [], "count": row.tx_count,
                "payment": row.payment_status, "revenue": row.revenue, "review": 0}
        block["bills"].append(bill)
        bills[row.shop_id, row.statement_id] = bill
    for row in lines:
        bill = bills.get((row.shop_id, row.statement_id))
        if bill is not None:
            bill["lines"].append(_line(row))
    return sales, receipts


def statements_to_check(db: Session, ws: UUID, shops, first: str, last: str) -> tuple[bool, bool]:
    """(something left to check on a statement of the period, an adjustment that names no order of the period)."""
    ids, a, b = list(shops), date.fromisoformat(first), date.fromisoformat(last)
    S, T, O = TikTokStatement, TikTokTransaction, TikTokOrder
    review = db.scalar(select(S.statement_id).where(S.workspace_id == ws, S.shop_id.in_(ids), S.statement_day >= a,
                                                    S.statement_day <= b, S.review != 0).limit(1))
    placed = exists().where(O.workspace_id == ws, O.shop_id == T.shop_id, O.order_id == T.order_id, O.order_day >= a,
                            O.order_day <= b)
    matched = and_(func.coalesce(T.label, "") != "", T.type != "OTHER_ADJUSTMENT", placed)
    loose = db.scalar(select(T.transaction_id).where(T.workspace_id == ws, T.shop_id.in_(ids), T.statement_day >= a,
                                                     T.statement_day <= b,
                                                     T.type.notin_(("ORDER", "GMV_PAYMENT_FOR_ADS")), ~matched).limit(1))
    return review is not None, loose is not None


def snapshots(db: Session, ws: UUID, days: list[str], shops) -> tuple[dict, dict]:
    """(shop, day) -> orders and estimates of the period, and every statement from its first day onwards."""
    first, last = date.fromisoformat(days[0]), date.fromisoformat(days[-1])
    ids = list(shops)
    sales = {key: {"orders": [], "pending": [], "review": mark.review, "at": _stamp(mark), "shop": key[0]}
             for key, mark in read_days(db, ws, ids, ORDERS, days[0], days[-1]).items()}
    receipts = {key: {"bills": [], "at": _stamp(mark), "shop": key[0]}
                for key, mark in read_days(db, ws, ids, BILLS, days[0]).items()}

    _fill_sales(db, ws, ids, first, last, sales)

    bills = {}
    heads = db.execute(select(TikTokStatement.__table__).where(
        TikTokStatement.workspace_id == ws, TikTokStatement.shop_id.in_(ids), TikTokStatement.statement_day >= first)
        .order_by(TikTokStatement.statement_day, TikTokStatement.statement_id))
    for row in heads:
        block = receipts.get((row.shop_id, row.statement_day.isoformat()))
        if block is not None:
            bill = {"id": row.statement_id, "source": row.settlement, "net": row.net, "lines": [], "count": row.tx_count,
                    "payment": row.payment_status, "revenue": row.revenue, "review": row.review}
            block["bills"].append(bill)
            bills[row.shop_id, row.statement_id] = bill
    lines = db.connection().execute(select(*_transaction_columns()).where(
        TikTokTransaction.workspace_id == ws, TikTokTransaction.shop_id.in_(ids), TikTokTransaction.statement_day >= first)
        .order_by(TikTokTransaction.statement_day, TikTokTransaction.position))
    for row in lines:
        bill = bills.get((row.shop_id, row.statement_id))
        if bill is not None:
            bill["lines"].append(_line(row))
    return sales, receipts


# ---------------------------------------------------------------- orders in the shape TikToday gives them

_ITEM_KEYS = (("id", "item_id"), ("product_id", "product_id"), ("product_name", "product_name"), ("sku_id", "sku_id"),
              ("sku_name", "sku_name"), ("seller_sku", "seller_sku"), ("quantity", "quantity"), ("sale_price", "sale_price"),
              ("return_quantity", "return_quantity"), ("display_status", "display_status"),
              ("package_status", "package_status"), ("return_status", "return_status"), ("refund_status", "refund_status"),
              ("status", "line_status"), ("sku_image", "sku_image"), ("product_image", "product_image"),
              ("shipping_provider_name", "shipping_provider"), ("cancel_reason", "cancel_reason"), ("cancel_user", "cancel_user"))


def api_orders(db: Session, ws: UUID, shop: str, first: str, last: str, *, cutoff: int | None = None) -> list[dict]:
    """Saved orders placed in [first, last]. ``cutoff`` drops the part of the first day after the same time yesterday."""
    a, b = date.fromisoformat(first), date.fromisoformat(last)
    items = _order_items(db, ws, [shop], a, b)
    q = select(TikTokOrder.__table__).where(TikTokOrder.workspace_id == ws, TikTokOrder.shop_id == shop,
                                            TikTokOrder.order_day >= a, TikTokOrder.order_day <= b)
    if cutoff is not None:
        q = q.where(or_(TikTokOrder.create_time < cutoff, TikTokOrder.order_day > a))
    out = []
    for row in db.execute(q.order_by(TikTokOrder.create_time, TikTokOrder.order_id)):
        lines = []
        for item in items.get((shop, row.order_id), []):
            stored = item._mapping
            lines.append({api: stored[column] for api, column in _ITEM_KEYS if stored[column] not in (None, "")})
        out.append({"id": row.order_id, "create_time": row.create_time, "status": row.status, "cancel_time": row.cancel_time,
                    "delivery_time": row.delivery_time, "collection_time": row.collection_time,
                    "shipping_provider": row.shipping_provider, "cancel_reason": row.cancel_reason,
                    "cancellation_initiator": row.cancel_initiator, "user_id": row.buyer_key,
                    "recipient_address": {"province": row.province}, "line_items": lines})
    return out


def oldest_read(db: Session, ws: UUID, shops, kind: str, first: str, last: str) -> datetime | None:
    marks = read_days(db, ws, shops, kind, first, last).values()
    return min((m.synced_at for m in marks), default=None)


# ---------------------------------------------------------------- statements

def statement_list(db: Session, ws: UUID, shop: str, first: str, last: str) -> list[dict]:
    rows = db.scalars(select(TikTokStatement).where(
        TikTokStatement.workspace_id == ws, TikTokStatement.shop_id == shop,
        TikTokStatement.statement_day >= date.fromisoformat(first), TikTokStatement.statement_day <= date.fromisoformat(last))
        .order_by(TikTokStatement.statement_day.desc(), TikTokStatement.statement_id.desc()))
    return [{"id": r.statement_id, "date": r.statement_day.isoformat(), "fee": r.fee_amount, "status": r.payment_status,
             "revenue": r.revenue_amount, "shipping": r.shipping_amount, "adjustment": r.adjustment_amount,
             "settlement": r.settlement} for r in rows]


def pending_totals(db: Session, ws: UUID, shop: str, first: str, last: str) -> tuple[int, int]:
    """Estimates of the orders placed in [first, last] that no saved statement has paid: (count, amount)."""
    P, T = TikTokPending, TikTokTransaction
    paid = exists().where(T.workspace_id == ws, T.shop_id == shop, T.order_id == P.order_id, T.type == "ORDER")
    count, amount = db.execute(select(func.count(), func.coalesce(func.sum(P.net), 0)).where(
        P.workspace_id == ws, P.shop_id == shop, P.order_day >= date.fromisoformat(first),
        P.order_day <= date.fromisoformat(last), ~paid)).one()
    return count, int(amount)


def statement_transactions(db: Session, ws: UUID, shop: str, statement_id: str) -> tuple[list[dict], int] | None:
    """Operating rows of a saved statement and its platform total, or None when it was never saved."""
    head = db.get(TikTokStatement, (ws, shop, statement_id))
    if head is None:
        return None
    rows = db.scalars(select(TikTokTransaction).where(
        TikTokTransaction.workspace_id == ws, TikTokTransaction.shop_id == shop,
        TikTokTransaction.statement_id == statement_id).order_by(TikTokTransaction.position))
    return [{"type": r.type, "transactionId": r.transaction_id, "order_id": r.order_id,
             "date": r.order_day.isoformat() if r.order_day else "", "shippingParts": r.shipping_parts,
             "adjustmentLabel": r.label, "fee": r.fee, "fees": r.fees, "seller_discount": r.seller_discount,
             "revenue": r.revenue, "shipping": r.shipping, "adjustment": r.adjustment, "settlement": r.settlement,
             "adsParts": r.ads_parts} for r in rows], head.settlement


# ---------------------------------------------------------------- one page of orders

def order_page(db: Session, ws: UUID, shops, first: str, last: str, *, page: int, size: int, search: str = "",
               state: str = "") -> dict:
    """Orders placed in the period with where their money stands, classified as the settlement report does."""
    ids, a, b = list(shops), date.fromisoformat(first), date.fromisoformat(last)
    O, T, P = TikTokOrder, TikTokTransaction, TikTokPending
    in_period = select(O.order_id).where(O.workspace_id == ws, O.shop_id.in_(ids), O.order_day >= a, O.order_day <= b)
    paid = (select(T.shop_id, T.order_id, func.sum(T.revenue).label("revenue"), func.sum(T.settlement).label("net"))
            .where(T.workspace_id == ws, T.shop_id.in_(ids), T.type == "ORDER", T.order_id.in_(in_period))
            .group_by(T.shop_id, T.order_id).subquery())
    waiting = (select(P.shop_id, P.order_id, func.sum(P.revenue).label("revenue"), func.sum(P.net).label("net"))
               .where(P.workspace_id == ws, P.shop_id.in_(ids), P.order_id.in_(in_period))
               .group_by(P.shop_id, P.order_id).subquery())
    kind = case((paid.c.order_id.is_not(None), "settled"), (O.status.in_(UNPAYABLE), "excluded"),
                (waiting.c.order_id.is_not(None), "pending"), else_="missing")
    q = (select(O.shop_id, O.order_id, O.status, O.order_day, O.create_time, kind.label("state"),
                case((kind == "settled", paid.c.revenue), (kind == "pending", waiting.c.revenue)).label("revenue"),
                case((kind == "settled", paid.c.net), (kind == "pending", waiting.c.net)).label("net"))
         .outerjoin(paid, (paid.c.shop_id == O.shop_id) & (paid.c.order_id == O.order_id))
         .outerjoin(waiting, (waiting.c.shop_id == O.shop_id) & (waiting.c.order_id == O.order_id))
         .where(O.workspace_id == ws, O.shop_id.in_(ids), O.order_day >= a, O.order_day <= b))
    if search:
        billed = exists().where(T.workspace_id == ws, T.shop_id == O.shop_id, T.order_id == O.order_id,
                                T.statement_id.contains(search, autoescape=True))
        q = q.where(or_(O.order_id.contains(search, autoescape=True), billed))
    if state:
        q = q.where(kind == state)
    total = db.scalar(select(func.count()).select_from(q.subquery()))
    rows = db.execute(q.order_by(O.create_time, O.order_id).offset((page - 1) * size).limit(size)).all()
    bills: dict = {}
    if rows:
        for r in db.execute(select(T.shop_id, T.order_id, T.statement_day, T.statement_id).where(
                T.workspace_id == ws, T.type == "ORDER", T.order_id.in_([r.order_id for r in rows])).distinct()):
            bills.setdefault((r.shop_id, r.order_id), []).append(r.statement_day.isoformat() + " · " + r.statement_id)
    return {"total": total, "page": page, "size": size,
            "rows": [{"shop": r.shop_id, "id": r.order_id, "status": r.status, "day": r.order_day.isoformat(),
                      "state": r.state, "revenue": None if r.revenue is None else int(r.revenue),
                      "net": None if r.net is None else int(r.net),
                      "bills": sorted(bills.get((r.shop_id, r.order_id), []))} for r in rows]}
