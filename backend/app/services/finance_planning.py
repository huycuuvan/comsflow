"""Plan writes append a revision. Readers use the latest version within a workspace."""
from datetime import datetime, timedelta, timezone
from uuid import uuid4

from fastapi import HTTPException
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError

from ..core.deps import audit
from ..engines import finance_planning as engine
from ..models_finance_planning import PlanningRevision as Revision
from . import finance


def today():
    return datetime.now(timezone(timedelta(hours=7))).date()


def _rows(ws, month, channel):
    return select(Revision).where(Revision.workspace_id == ws, Revision.month == month, Revision.channel == channel)


def save(db, ctx, month, channel, item, version, payload):
    ws = ctx.workspace_id
    item = item or str(uuid4())
    latest = db.scalar(_rows(ws, month, channel).where(Revision.item == item).order_by(Revision.version.desc()).limit(1))
    if latest is None and version:
        raise HTTPException(404, "Không tìm thấy kế hoạch trong kỳ này.")
    conflict = "Kế hoạch đã thay đổi. Hãy tải lại trước khi lưu."
    if latest and latest.version != version:
        raise HTTPException(409, conflict)
    row = Revision(workspace_id=ws, month=month, channel=channel, item=item, version=version + 1,
                   payload=payload, created_by=ctx.user.id)
    db.add(row)
    try:
        db.flush()
        audit(db, ctx, "planning.save", "finance_planning_revision", row.id,
              {"item": item, "month": month, "channel": channel, "version": row.version})
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(409, conflict)
    return {"item": item, "version": version + 1}


def _overview(db, ws, month):
    start, end, elapsed = engine.month_bounds(month, today())
    # Compute all channels together to keep shared cost allocation consistent.
    ov = finance.overview(db, ws, start.isoformat(), start.replace(day=elapsed).isoformat()) if elapsed else None
    return ov, end.day, elapsed


def _actual(ov, scope):
    if not ov:
        return {"actual": {}, "daily": {}, "warnings": [], "coverage": {}}
    return engine.actuals(ov, scope)


def _plans(db, ws, month=None):
    query = select(func.max(Revision.id)).where(Revision.workspace_id == ws, Revision.item == "budget")
    if month:
        query = query.where(Revision.month == month)
    latest = query.group_by(Revision.month, Revision.channel)
    return db.scalars(select(Revision).where(Revision.workspace_id == ws, Revision.id.in_(latest))
                      .order_by(Revision.month.desc(), Revision.channel))


def read(db, ws, month, channel):
    ov, days, elapsed = _overview(db, ws, month)
    plans = {r.channel: {"version": r.version, **r.payload, "targets": engine.project(r.payload)}
             for r in _plans(db, ws, month)}
    actions = {}
    for row in db.scalars(_rows(ws, month, channel).where(Revision.item != "budget").order_by(Revision.id.desc())):
        action = actions.setdefault(row.item, {"item": row.item, "version": row.version, **row.payload, "history": []})
        action["history"].append({"at": row.created_at, "version": row.version, **row.payload})
    scopes = ("all", "tiktok", "shopee", "retail")
    return {"days": days, "elapsed": elapsed, "today": today(), "plans": plans,
            "reports": {s: _actual(ov, s) for s in scopes}, "actions": list(actions.values())}


def goal_cards(db, ws):
    """Read-only projections for the existing financial overview. No duplicate goal records."""
    month = None
    for row in _plans(db, ws):
        if month != row.month:
            month = row.month
            ov, _, _ = _overview(db, ws, month)
        actual = _actual(ov, row.channel)["actual"]
        targets = engine.project(row.payload)
        for i, (metric, key) in enumerate((("revenue", "gmv"), ("profit", "profit"))):
            target = targets[key]
            value = actual.get(key)
            yield {"id": -(row.id * 2 + i), "month": month, "channel": row.channel, "metric": metric, "source": "live",
                   "target": target, "actual": value, "progress": value / target if value is not None and target else 0,
                   "managed": True}
