"""Workspace-scoped inputs for the Shopee dashboards."""
from datetime import date, timedelta

from ..engines import finance_planning as planning, shopee_analysis as analysis
from . import finance, finance_planning


def report(db, ws, start, end):
    overview = finance.overview(db, ws, start, end)
    first, last = date.fromisoformat(start), date.fromisoformat(end)
    span = (last - first).days + 1
    previous = None
    if first.toordinal() > span and last < finance_planning.today():
        past = finance._facts(db, ws, "shopeeRows", (first - timedelta(days=span)).isoformat(),
                              (first - timedelta(days=1)).isoformat())
        if len({r.row_date for r in past}) == span:
            previous = analysis.history([r.payload for r in past])
    current = [r.payload for r in finance._facts(db, ws, "shopeeRows", start, end)]
    ads = [r.payload for r in finance._facts(db, ws, "shopeeAds", start, end)]
    result = analysis.analyze(overview["reports"]["shopee"], current, ads, overview["expense_allocation"],
                              finance.build_resolver(db, ws), finance.get_settings(db, ws)["shopee"], previous)
    result["targets"] = None
    if start[:7] == end[:7]:
        result["targets"] = next((planning.project(r.payload) for r in finance_planning._plans(db, ws, start[:7])
                                  if r.channel == "shopee"), None)
    return result
