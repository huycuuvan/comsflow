"""Read sales for product costing. Preview uses an in-memory price list only."""
from datetime import date, timedelta

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import selectinload

from .. import models as m
from ..core.deps import audit
from ..engines import cogs_analysis as cogs
from ..engines.common import norm
from ..engines.variant_cost import make_cost_map, make_resolver
from . import finance, finance_cache, finance_tiktok_sync, tiktok_store


def _synced(db, ws, start, end, settings, resolve):
    """(order lines of the synced TikTok days, whether a day of the period was never synced), or None when the period is
    read from the uploaded files. A period with a gap has no lines. Kept until data changes: a month takes seconds."""
    def build():
        shops = finance_tiktok_sync.active_shops(db, ws)
        through = tiktok_store.read_through(db, ws, shops, (tiktok_store.ORDERS, tiktok_store.BILLS), start, end)
        parsed = finance_tiktok_sync.dashboard(db, ws, start, through, resolve, finance.tiktok_assumptions(settings))
        if parsed is None:
            return None
        # Cancelled orders sold nothing and cost nothing.
        # A wholly refunded order stays: its goods had a cost, and a missing price must show.
        lines = [(d["date"], d["lookup"], d["sku"], d["lineQty"], d["gmv"], d.get("factor", 1))
                 for d in parsed["detail"] if not d.get("cancelled")]
        # ``issues`` of an empty result means the period could not be read at all.
        return lines, bool(parsed["api"]["issues"]) and not parsed["detail"], through if through != end else None
    return finance_cache.remember(db, ("cogs-lines", ws, start, end), build)


def _market(db, ws, start, end):
    return [[r.payload for r in finance._facts(db, ws, kind, start, end)] for kind in ("tiktokRows", "shopeeRows")]


def _calculate(facts, settings, resolve, start, end, synced=None):
    """TikTok comes wholly from the synced order lines when there are any, never added to the uploaded rows."""
    tt, sp = facts
    tiktok = (cogs.tiktok_rows(tt, resolve, finance.tiktok_assumptions(settings), start, end) if synced is None
              else cogs.synced_rows(synced[0], resolve))
    return tiktok + cogs.shopee_rows(sp, resolve, settings["shopee"], start, end)


def report(db, ws, start, end):
    a, b = date.fromisoformat(start), date.fromisoformat(end)
    days = (b - a).days + 1
    resolver = finance.build_resolver(db, ws)
    settings = finance.get_settings(db, ws)

    def period(first, last):
        synced = _synced(db, ws, first, last, settings, resolver)
        rows = _calculate(_market(db, ws, first, last), settings, resolver, first, last, synced)
        orders = db.scalars(select(m.RetailOrder).options(selectinload(m.RetailOrder.lines)).where(
            m.RetailOrder.workspace_id == ws, m.RetailOrder.status == "completed",
            m.RetailOrder.date.between(date.fromisoformat(first), date.fromisoformat(last))))
        rows.extend(cogs.retail_rows(finance._order_dict(o) for o in orders))
        return cogs.grouped(rows)

    previous = []
    previous_from = previous_to = None
    if a.toordinal() > days:
        previous_from, previous_to = (a - timedelta(days=days)).isoformat(), (a - timedelta(days=1)).isoformat()
        prior = period(previous_from, previous_to)
        for channel in finance.CHANNELS:
            subset = [r for r in prior if r["channel"] == channel]
            if subset:
                previous.append(dict(channel=channel, days=len({r["date"] for r in subset}),
                                     cost=None if any(r["reason"] for r in subset) else sum(r["cost"] for r in subset)))
    rows = period(start, end)
    synced = _synced(db, ws, start, end, settings, resolver)
    notice = None
    if synced and synced[1]:
        notice = "Kỳ này còn ngày chưa đồng bộ TikTok Shop nên chưa tính giá vốn kênh này. Vào TikTok Shop, bấm Đồng bộ API."
    elif synced and synced[2]:
        notice = f"Giá vốn TikTok Shop tính đến {date.fromisoformat(synced[2]):%d/%m/%Y}. Các ngày sau chưa đồng bộ."
    return dict(rows=rows, previous=previous, previousFrom=previous_from, previousTo=previous_to,
                days=days, start=start, end=end, notice=notice)


def _catalog(db, ws, lock=False):
    query = select(m.UnitCost).where(m.UnitCost.workspace_id == ws)
    units = list(db.scalars(query.order_by(m.UnitCost.id).with_for_update() if lock else query))
    structures = {s.parent_code: s.structure for s in db.scalars(
        select(m.CostStructure).where(m.CostStructure.workspace_id == ws))}
    current = [dict(key=u.key, cost=u.cost, note=u.note) for u in units]
    return units, current, structures


def preview(db, ws, records, start, end, *, sheet=False):
    _, current, structures = _catalog(db, ws)
    changes = cogs.validate(records, current, {norm(k) for k in structures}, preserve_note=sheet)
    result = {"changes": changes, "impact": []}
    if any(c["error"] for c in changes):
        return result
    prices = {r["key"]: r["cost"] for r in current}
    settings = finance.get_settings(db, ws)
    facts = _market(db, ws, start, end)
    synced = _synced(db, ws, start, end, settings, make_resolver(make_cost_map(list(prices.items())), structures))

    def simulation():
        resolver = make_resolver(make_cost_map(list(prices.items())), structures)
        return _calculate(facts, settings, resolver, start, end, synced)

    before = simulation()
    prices.update({r["key"]: r["cost"] for r in changes})
    after = simulation()
    for channel in ("tiktok", "shopee"):
        pairs = [(x, y) for x, y in zip(before, after) if x["channel"] == channel and
                 (x["reason"], x["cost"]) != (y["reason"], y["cost"])]
        if pairs:
            result["impact"].append(dict(channel=channel, count=len(pairs),
                resolved=sum(bool(x["reason"] and not y["reason"]) for x, y in pairs),
                delta=sum(x["cost"] - y["cost"] for x, y in pairs if not x["reason"] and not y["reason"]),
                newCost=sum(y["cost"] for x, y in pairs if x["reason"] and not y["reason"])))
    return result


def commit(db, ctx, records):
    units, current, structures = _catalog(db, ctx.workspace_id, lock=True)
    changes = cogs.validate(records, current, {norm(k) for k in structures})
    existing = {u.key: u for u in units}
    saved = 0
    for change, record in zip(changes, records):
        if change["error"]:
            raise HTTPException(422, change["error"])
        if change["previous"] != record["previous"] or change["structured"] != record["structured"]:
            raise HTTPException(409, "Bảng giá đã thay đổi. Hãy xem trước lại để tránh ghi đè.")
        key = change["key"]
        row = existing.get(key)
        if row and (row.cost, row.note) == (change["cost"], change["note"]):
            continue
        if row is None:
            row = m.UnitCost(workspace_id=ctx.workspace_id, key=key)
            db.add(row)
        row.cost, row.note = change["cost"], change["note"]
        audit(db, ctx, "unit_cost.upsert", "unit_cost", key, {"cost": row.cost})
        saved += 1
    try:
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(409, "Có mã vừa được thêm. Hãy kiểm tra lại bảng giá.") from exc
    return {"saved": saved}
