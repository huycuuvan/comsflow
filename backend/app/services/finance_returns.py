"""Finance reads TikToday and the existing reverse-operations records. Never posts a P&L adjustment."""
from datetime import date, datetime, timedelta
from functools import lru_cache

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session, defer, raiseload, selectinload, with_loader_criteria

from ..core.deps import Ctx
from ..engines import returns_v25 as rules, tiktok_returns as engine
from ..models_returns import ReturnCase, ReturnItem
from ..models_returns_v25 import ReturnCaseExtras
from . import (finance_orders, returns, returns_v25_access, returns_v25_report, tiktok_shops, tiktok_store as store,
               tiktoday)


def _details(db, ctx, records, today):
    if not records:
        return []
    ws = ctx.workspace_id
    facts = {r["id"]: r for r in records}
    names = {}
    if returns_v25_access.can_see_personal(ctx):
        for extra in db.scalars(select(ReturnCaseExtras).where(ReturnCaseExtras.workspace_id == ws,
                                                               ReturnCaseExtras.case_id.in_(facts.keys()))):
            names[extra.case_id] = returns_v25_access.extras_dict(extra, ctx)["customer_name"]
    stmt = select(ReturnCase).where(ReturnCase.workspace_id == ws, ReturnCase.order_channel == "tiktok",
                                    ~ReturnCase.source_inactive, ReturnCase.id.in_(facts.keys())).options(
        defer(ReturnCase.source_rows), raiseload(ReturnCase.parcels), selectinload(ReturnCase.items),
        with_loader_criteria(ReturnItem, (ReturnItem.workspace_id == ws) & ReturnItem.active))
    families = returns.sku_family_map(db, ws)

    @lru_cache(maxsize=None)
    def cost(code, variation):
        return returns.unit_cost(db, ws, code, variation, families)

    out = []
    for case in db.scalars(stmt):
        r = facts[case.id]
        kind = r["kind"] if r["is_return"] else ("redelivered" if r["redelivered"] else "failed")
        if kind == "failed" and case.shipping_state == "cancelled_before_handover":
            kind = "cancel"
        verify = kind == "failed" and case.obligation == "verify" and not case.has_receipt and case.shipping_state == "unknown"
        reason = rules.effective_reason(refund_only=r["refund_only"], manual_group=r["refund_manual_group"] or "",
                                        manual_code=r["refund_reason_code"] or "", manual_reason=r["refund_manual_reason"] or "",
                                        source_reason=case.reason_text)
        denied = r["rejected"] or r["refund_check_status"] == "platform_rejected"
        rejected = r["is_return"] and (denied or case.source_cancelled)
        physical = not (rejected or r["refund_only"] or r["redelivered"] or case.no_physical_return
                        or case.obligation == "not_required")
        inspected = case.inspection_status != "pending" and not case.inspection_partial and not case.inspection_stale
        loss = 0 if inspected and case.items else None
        lines = []
        for item in case.items:
            label = item.variation or " · ".join(x for x in (item.color, item.size) if x)
            code = families.get(item.product_code.upper()) or engine.code_for(item.name, item.product_code) or item.product_code
            lines.append({"code": code, "name": item.name, "sku": label, "seller": item.seller_sku,
                          "image": "", "qty": item.qty_expected or item.qty_received})
            damaged = item.qty_damaged + item.qty_missing
            if loss is not None and damaged:
                value = cost(item.product_code, item.variation)
                loss = None if value is None else loss + damaged * value
        paid = case.refund_paid and not (case.financial_conflict or rejected) and r["is_return"]
        partial = bool(paid and case.order_amount and case.refund_amount and 0 < case.refund_amount < case.order_amount)
        received = case.has_receipt and case.received_parcels >= case.parcel_count
        out.append({"request": case.external_id, "order": case.order_number, "shop": case.shop, "event": r["day"],
                    "fallback": r["fallback"], "placed": rules.day_of(case.ordered_at), "kind": kind,
                    "reason": reason, "carrier": case.carrier, "status": case.platform_status,
                    "customerName": names.get(case.id, ""),
                    "verifyDelivery": verify, "noReturn": not physical,
                    "withdrawn": case.source_cancelled and not denied,
                    "requestedTime": int(case.requested_at.timestamp()) if case.requested_at else None,
                    "rejected": rejected, "paid": paid, "refund": case.refund_amount if not case.financial_conflict else None,
                    "conflict": case.financial_conflict or case.data_conflict or case.obligation_conflict,
                    "partial": partial, "received": received, "awaiting": physical and not received and case.obligation == "required",
                    "overdue": physical and returns.is_overdue(case, today), "loss": loss, "missingCost": inspected and loss is None,
                    "checked": inspected, "expected": case.expected_at, "review": r["refund_check_status"],
                    "lines": lines})
    return out


def report(db: Session, ctx: Ctx, date_from: str, date_to: str, basis: str):
    ws = ctx.workspace_id
    personal = returns_v25_access.can_see_personal(ctx)
    now = datetime.now(tiktoday.VN_TZ)
    start = datetime.fromisoformat(date_from).replace(tzinfo=tiktoday.VN_TZ)
    last = min(date.fromisoformat(date_to), now.date())
    if start.date() > last or (last - start.date()).days >= 31 or start.date() == date.min:
        raise HTTPException(422, "Chọn tối đa 31 ngày, từ hôm nay trở về trước.")
    date_to = last.isoformat()
    through = None
    if basis == "placed" and store.has_data(db, ws):
        linked = [s["shop_id"] for s in tiktok_shops.active(db, ws) if s["linked"]]
        cut = store.read_through(db, ws, linked, (store.ORDERS,), date_from, date_to)
        if cut != date_to:
            date_to = through = cut
    until = min(now + timedelta(seconds=1), start + timedelta(days=(last - start.date()).days + 1))
    # A request for a sale placed in the period may have arrived later.
    records = returns_v25_report.case_rows(db, ws, date_from, now.date().isoformat() if basis == "placed" else date_to,
                                          channel="tiktok")
    if basis == "placed":
        records = [r for r in records if not r["ordered_at"] or date_from <= rules.day_of(r["ordered_at"]) <= date_to]
    wanted = {r["order_number"] for r in records}
    mapping = tiktok_shops.product_codes(db, ws)
    # Cancellations are asked by the day they happened, whatever day the order was placed, so they are read live.
    saved = basis == "placed" and store.has_data(db, ws)
    shops = []
    for s in tiktok_shops.active(db, ws):
        sid = s["shop_id"]
        result = {"id": sid, "name": s["name"], "ok": False, "totals": {}, "index": {}, "missing": 0}
        if s["linked"] and saved:
            if store.missing_days(db, ws, [sid], store.ORDERS, date_from, date_to):
                result["issue"] = "Kỳ này chưa đồng bộ đủ. Bấm Đồng bộ đơn hàng rồi tải lại."
            else:
                orders = store.api_orders(db, ws, sid, date_from, date_to)
                result.update(engine.order_data(orders, mapping, wanted, date_from, date_to, basis, personal=personal))
                result["ok"] = True
        elif s["linked"]:
            try:
                with tiktoday.connect() as client:
                    orders = (finance_orders._shop_orders(client, sid, start, until, None) if basis == "placed"
                              else client.cancellations(sid, start, now + timedelta(seconds=1)))
                    result.update(engine.order_data(orders, mapping, wanted, date_from, date_to, basis, personal=personal))
                    result["ok"] = True
            except (HTTPException, tiktoday.TikTodayError, ValueError, TypeError, KeyError, AttributeError, OverflowError, OSError):
                # An incomplete shop must not supply partial counts or denominators.
                result["issue"] = "Chưa đọc đủ đơn TikToday. Kiểm tra kết nối rồi tải lại."
        else:
            result["issue"] = "Chưa liên kết TikToday."
        shops.append(result)
    if basis == "placed":
        matched_ids = {oid for s in shops for oid in s["index"]}
        records = [r for r in records if r["ordered_at"] or r["order_number"] in matched_ids or r["day"] <= date_to]
    cases = []
    for i in range(0, len(records), 5000):
        cases.extend(_details(db, ctx, records[i:i + 5000], now.date()))
    report = engine.combine(shops, cases, date_from, date_to, basis)
    report["missingDates"] += returns_v25_report.undated_count(db, ws, "tiktok")
    return {**report, "at": now.strftime("%H:%M"), "from": date_from, "to": date_to, "basis": basis,
            **({"through": through} if through else {})}
