"""Read-only expense analysis. All channels must be computed before filtering shared costs."""
from datetime import date, timedelta

from sqlalchemy import select

from .. import models as m
from ..engines import expense_analysis as analysis, finance_planning as planning
from . import finance, finance_planning


def _share(db, ws):
    return float(finance.get_settings(db, ws)["shared"].get("tiktokExpenseShare", 50))


def preview(db, ws, item, start, end, expense_id):
    ov = finance.overview(db, ws, start, end)
    share = _share(db, ws)
    existing = [finance.expense_dict(e) for e in db.scalars(select(m.Expense).where(
        m.Expense.workspace_id == ws, m.Expense.kind == item["kind"])) if e.id != expense_id]
    result = analysis.preview(item, finance.channel_bases(ov["reports"]), start, end, share)
    result["duplicate"] = "preview" in analysis.duplicate_keys([*existing, {**item, "id": "preview"}], share)
    return result


def report(db, ws, start, end):
    items = [finance.expense_dict(e) for e in db.scalars(select(m.Expense).where(
        m.Expense.workspace_id == ws).order_by(m.Expense.created_at.desc()))]
    ov = finance.overview(db, ws, start, end)
    first, last = date.fromisoformat(start), date.fromisoformat(end)
    span = (last - first).days + 1
    previous = None
    if first.toordinal() > span:
        previous = finance.overview(db, ws, (first - timedelta(days=span)).isoformat(),
                                    (first - timedelta(days=1)).isoformat())
    result = analysis.analyze(items, ov, previous, finance.channel_bases(ov["reports"]), _share(db, ws))
    result["budget"] = None
    if start[:7] == end[:7]:
        month = start[:7]
        plans = [{"channel": p.channel, "payload": p.payload} for p in finance_planning._plans(db, ws, month)]
        limits = [{"category": b.category, "channel": b.channel, "amount": b.amount}
                  for b in db.scalars(select(m.Budget).where(m.Budget.workspace_id == ws, m.Budget.month == month))]
        if plans or limits:
            a, _, elapsed = planning.month_bounds(month, finance_planning.today())
            actual = None
            if elapsed:
                b = a.replace(day=elapsed)
                actual = ov if (a, b) == (first, last) else finance.overview(db, ws, a.isoformat(), b.isoformat())
            result["budget"] = analysis.budgets(month, actual, plans, limits, items)
    return result
