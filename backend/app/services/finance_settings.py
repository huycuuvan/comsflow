"""Finance configuration and scoped, read-only history. No shop credentials in responses."""
from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError

from .. import models as m
from ..core.deps import audit
from ..engines import finance_alerts
from . import finance, finance_planning

RULES = "finance_alerts"


def _row(db, ws, key, lock=False):
    query = select(m.Setting).where(m.Setting.workspace_id == ws, m.Setting.key == key)
    return db.scalar(query.with_for_update() if lock else query)


def _values(key, row):
    defaults = finance_alerts.defaults() if key == RULES else finance.DEFAULT_SETTINGS[key]
    return {**defaults, **(row.value if row else {})}


def rules(db, ws):
    return _values(RULES, _row(db, ws, RULES))


def check(db, ws, start, end):
    config = rules(db, ws)
    ov = finance.overview(db, ws, start, end)
    return {"rules": config, "results": finance_alerts.evaluate(ov, config, finance_planning.today())}


def update(db, ctx, key, patch, expected=None):
    row = _row(db, ctx.workspace_id, key, lock=True)
    before = _values(key, row)
    if expected is not None and any(k not in expected or expected[k] != before[k] for k in patch):
        raise HTTPException(409, "Có thiết lập vừa thay đổi. Hãy tải lại trang, kiểm tra giá trị mới rồi lưu lại.")
    changes = {k: {"before": before[k], "after": v} for k, v in patch.items() if before[k] != v}
    if not changes:
        return before
    if row is None:
        row = m.Setting(workspace_id=ctx.workspace_id, key=key, value={})
        db.add(row)
    row.value = {**row.value, **patch}
    audit(db, ctx, "settings.update", "settings", key, {"changes": changes})
    try:
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(409, "Thiết lập đã thay đổi. Hãy tải lại trang trước khi lưu.") from exc
    return {**before, **patch}


def history(db, ws, offset):
    query = (select(m.AuditLog, m.User.full_name, m.User.email)
             .outerjoin(m.User, m.User.id == m.AuditLog.user_id)
             .where(m.AuditLog.workspace_id == ws, m.AuditLog.entity == "settings",
                    m.AuditLog.action == "settings.update",
                    m.AuditLog.entity_id.in_([*finance.DEFAULT_SETTINGS, RULES]))
             .order_by(m.AuditLog.at.desc(), m.AuditLog.id.desc()).offset(offset).limit(21))
    rows = db.execute(query).all()
    items = []
    for log, name, email in rows[:20]:
        allowed = finance_alerts.METRICS if log.entity_id == RULES else finance.DEFAULT_SETTINGS[log.entity_id]
        # Old records only stored submitted values. Never infer a previous value.
        changes = log.data.get("changes")
        if changes is None:
            changes = {k: {"after": v} for k, v in log.data.items()}
        items.append({"id": log.id, "at": log.at, "user": name or email or "Hệ thống", "group": log.entity_id,
                      "changes": {k: v for k, v in changes.items() if k in allowed}})
    return {"items": items, "more": len(rows) > 20}
