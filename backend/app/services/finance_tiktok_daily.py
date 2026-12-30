"""The figures of each order day, kept in ``tt_daily`` so that opening a period adds days up instead of reading every
order again. A day is worked out when first needed (or ahead of time by ``prebuild``) and dropped whenever its data
changes; its version covers the cost prices, product codes, shops, assumptions and the code that calculates."""
import hashlib
import json
from datetime import datetime, timedelta
from functools import lru_cache
from pathlib import Path

from sqlalchemy import delete, insert, select

from . import finance, finance_tiktok_sync as sync_service, tiktok_shops, tiktok_store as store, tiktoday as tt
from .. import models as m
from ..engines import tiktok_daily, tiktok_dashboard
from ..engines.common import date_range
from ..models_tiktok import TikTokDaily, TikTokSyncDay

# A change to any of these changes the figures, so every kept day is worked out again.
_CODE = ("tiktok_daily.py", "tiktok_dashboard.py", "tiktok_fees.py", "tiktok_product.py", "tiktok_sync.py",
         "variant_cost.py", "production_sales.py", "common.py")
# How far back days are prepared ahead of time; older ones are worked out when first opened.
PREBUILD_DAYS = 92


@lru_cache(maxsize=1)
def _code_version() -> str:
    engines = Path(tiktok_daily.__file__).parent
    return hashlib.sha1(b"".join((engines / name).read_bytes() for name in _CODE)).hexdigest()


def version(db, ws, assumptions, shops) -> str:
    prices = db.execute(select(m.UnitCost.key, m.UnitCost.cost).where(m.UnitCost.workspace_id == ws)
                        .order_by(m.UnitCost.key)).all()
    structures = db.execute(select(m.CostStructure.parent_code, m.CostStructure.structure)
                            .where(m.CostStructure.workspace_id == ws).order_by(m.CostStructure.parent_code)).all()
    inputs = [_code_version(), assumptions["returnRate"], [list(row) for row in prices],
              [list(row) for row in structures], sorted(tiktok_shops.product_codes(db, ws).items()),
              sorted((sid, shop["linked"]) for sid, shop in shops.items())]
    return hashlib.sha1(json.dumps(inputs, sort_keys=True, default=str).encode()).hexdigest()


def _kept(db, ws, days, current) -> set:
    return {d.isoformat() for d in db.scalars(select(TikTokDaily.day).where(
        TikTokDaily.workspace_id == ws, TikTokDaily.kind == "day", TikTokDaily.version == current,
        TikTokDaily.day >= datetime.fromisoformat(days[0]).date(),
        TikTokDaily.day <= datetime.fromisoformat(days[-1]).date()))}


def ensure(db, ws, days, shops, assumptions) -> str:
    """Work out the days not kept yet, one transaction each. Every day must have been synced."""
    current = version(db, ws, assumptions, shops)
    missing = sorted(set(days) - _kept(db, ws, days, current)) if days else []
    if not missing:
        return current
    resolver = finance.build_resolver(db, ws)
    mapping = tiktok_shops.product_codes(db, ws)
    names = {sid: shop["name"] for sid, shop in shops.items()}
    for day in missing:
        store.lock_daily(db, ws)
        if day in _kept(db, ws, [day], current):  # another request did it while we waited
            db.commit()
            continue
        sales, receipts = store.day_snapshot(db, ws, day, shops)
        summary = sync_service._summary([day], shops, sales, receipts, True)
        parsed = tiktok_dashboard.parse(summary, sales, receipts, resolver, assumptions, mapping, True)
        if summary["total"] is None:  # not synced after all
            db.commit()
            continue
        totals, lines = tiktok_daily.build(parsed, summary["total"])
        on = datetime.fromisoformat(day).date()
        db.execute(delete(TikTokDaily).where(TikTokDaily.workspace_id == ws, TikTokDaily.day == on))
        row = {"workspace_id": ws, "day": on, "version": current}
        db.execute(insert(TikTokDaily), [{**row, "kind": "day", "name": "", "data": totals}] +
                   [{**row, "kind": kind, "name": name[:200], "data": data} for kind, name, data in lines])
        db.commit()
    return current


def prepare(db, ws, start, end) -> None:
    """Work out the synced days of a period before its report is asked for. Kept answers are dropped by any write, so
    the days are written first, not while an answer is being made."""
    if not store.has_data(db, ws):
        return
    shops = sync_service._shops(db, ws)
    last = min(end, datetime.now(tt.VN_TZ).date().isoformat())
    if start > last or not shops or not all(s["linked"] for s in shops.values()):
        return
    read = {kind: store.read_days(db, ws, shops, kind, start, last) for kind in (store.ORDERS, store.BILLS)}
    days = [d for d in date_range(start, last) if all((shop, d) in found for found in read.values() for shop in shops)]
    if days:
        ensure(db, ws, days, shops, finance.tiktok_assumptions(finance.get_settings(db, ws)))


def load(db, ws, start, end, resolver, assumptions):
    """What ``finance_tiktok_sync.dashboard`` answers, added up from the kept days (no order lines). Anything it cannot
    answer from them (nothing synced, a day missing, a shop unlinked) is left to ``dashboard`` itself."""
    def whole():
        return sync_service.dashboard(db, ws, start, end, resolver, assumptions)

    if not store.has_data(db, ws):
        return whole()
    days = date_range(start, min(end, datetime.now(tt.VN_TZ).date().isoformat()))
    shops = sync_service._shops(db, ws)
    if not days or not shops or not all(s["linked"] for s in shops.values()):
        return whole()
    marks = {kind: store.read_days(db, ws, shops, kind, days[0]) for kind in (store.ORDERS, store.BILLS)}
    wanted = [(shop, day) for shop in shops for day in days]
    if any(key not in found for found in marks.values() for key in wanted):
        return whole()
    current = ensure(db, ws, days, shops, assumptions)
    rows = db.scalars(select(TikTokDaily.data).where(
        TikTokDaily.workspace_id == ws, TikTokDaily.kind == "day", TikTokDaily.version == current,
        TikTokDaily.day >= datetime.fromisoformat(days[0]).date(),
        TikTokDaily.day <= datetime.fromisoformat(days[-1]).date()).order_by(TikTokDaily.day)).all()
    if len(rows) != len(days):  # a sync replaced a day just now
        return whole()
    review, adjustment = store.statements_to_check(db, ws, shops, days[0], days[-1])
    return tiktok_daily.assemble(rows, review=review, adjustment=adjustment)


def lines(db, ws, days, kind, name) -> list[tuple[str, list]]:
    """(day, kept lines) of one product or charge over the days, earliest first."""
    return [(day.isoformat(), data) for day, data in db.execute(select(TikTokDaily.day, TikTokDaily.data).where(
        TikTokDaily.workspace_id == ws, TikTokDaily.kind == kind, TikTokDaily.name == name[:200],
        TikTokDaily.day >= datetime.fromisoformat(days[0]).date(),
        TikTokDaily.day <= datetime.fromisoformat(days[-1]).date()).order_by(TikTokDaily.day))]


def prebuild(db) -> int:
    """Work out the recent synced days of every workspace ahead of time, so the first person to open them does not
    wait. Reads only the database."""
    since = datetime.now(tt.VN_TZ).date() - timedelta(days=PREBUILD_DAYS)
    done = 0
    for ws in db.scalars(select(TikTokSyncDay.workspace_id).distinct()).all():
        shops = sync_service._shops(db, ws)
        if not shops or not all(s["linked"] for s in shops.values()):
            continue
        read = {kind: store.read_days(db, ws, shops, kind, since.isoformat()) for kind in (store.ORDERS, store.BILLS)}
        days = sorted({day for _, day in read[store.ORDERS]})
        days = [d for d in days if all((shop, d) in read[kind] for kind in read for shop in shops)]
        if days:
            ensure(db, ws, days, shops, finance.tiktok_assumptions(finance.get_settings(db, ws)))
            done += len(days)
    return done
