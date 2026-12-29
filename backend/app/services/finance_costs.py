"""Read-only TikTok cost analysis and isolated settlement checks."""
from datetime import date, datetime, timedelta

from sqlalchemy.orm import Session

from ..engines import finance_planning as planning, tiktok_costs as costs
from ..engines.common import date_range
from . import finance, finance_planning, tiktoday, tiktok_shops, tiktok_store as store


def report(db: Session, ws, start: str, end: str):
    today = finance_planning.today().isoformat()
    dates = date_range(start, min(today, end))
    resolver = finance.build_resolver(db, ws)
    current = finance.tiktok_report(db, ws, start, end, resolver=resolver, automatic_only=True)
    rows = finance._facts(db, ws, "tiktokRows", start, end)
    video = finance._facts(db, ws, "campaignRows") if current["ads"]["source"] in ("auto", "imported", "video") else []
    result = costs.period(current, (r.payload for r in rows), (r.payload for r in video), dates)
    result["adsWarnings"] = [w for w in current["warnings"] if "ADS" in w]
    result.update(previous=None, plan=None, start=start, end=end, today=today)
    first = date.fromisoformat(start)
    if end < today and len(current["daily"]) == len(dates) and first.toordinal() > len(dates):
        a = (first - timedelta(days=len(dates))).isoformat()
        b = (first - timedelta(days=1)).isoformat()
        prior = finance.tiktok_report(db, ws, a, b, resolver=resolver, automatic_only=True)
        if len(prior["daily"]) == len(dates):
            result["previous"] = {"from": a, "to": b, **costs.cost_totals(prior)}

    if start[:7] == end[:7]:
        for row in finance_planning._plans(db, ws, start[:7]):
            if row.channel == "tiktok":
                target = planning.project(row.payload)
                result["plan"] = {"platform": target["platform"], "ads": target["adTotal"],
                                  "ops": target["fixed"] + target["variable"], "cogs": target["cogs"], "tax": target["tax"]}
    return result


_pages = tiktoday.finance_pages


def statements(db, ws, start, end):
    shops = tiktok_shops.active(db, ws)
    if not shops:
        return {"shops": []}
    last = min(end, datetime.now(tiktoday.VN_TZ).date().isoformat())
    if start <= last and not store.missing_days(db, ws, [s["shop_id"] for s in shops], store.BILLS, start, last):
        return {"shops": [{"id": s["shop_id"], "name": s["name"], "region": s["region"], "error": "",
                           "statements": store.statement_list(db, ws, s["shop_id"], start, last)} for s in shops]}
    since = datetime.fromisoformat(start).replace(tzinfo=tiktoday.VN_TZ)
    until = datetime.fromisoformat(end).replace(tzinfo=tiktoday.VN_TZ)
    with tiktoday.connect() as client:
        def read(shop_id):
            data = client.statements(shop_id, statement_time_ge=int(since.timestamp()),
                                     statement_time_lt=int(until.timestamp()) + 86400)
            return {"statements": tiktoday.statement_rows(data)}
        return {"shops": tiktoday.read_each(shops, read)}


def transactions(db, ws, shop_id, statement_id, *, detail=False):
    tiktok_shops.require(db, ws, shop_id)
    saved = store.statement_transactions(db, ws, shop_id, statement_id)
    if saved:
        (rows, source_total), complete = saved, True
    else:
        with tiktoday.connect() as client:
            data = client.statement_transactions(shop_id, statement_id)
        (rows, source_total), complete = tiktoday.operating_transactions(data), not data.get("next_page_token")
    if detail:
        return {"transactions": rows, "sourceTotal": source_total, "complete": complete}
    return {**costs.statement(rows), "sourceTotal": source_total}
