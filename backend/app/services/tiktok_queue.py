"""The TikTok sync queue, kept in Postgres.

A job is one press of the sync button: one task per shop, day and kind. Worker threads of the app take tasks with
``FOR UPDATE SKIP LOCKED``; each task reads TikToday with no database transaction open, then saves its day in one.
A restart loses nothing: finished days are saved, the rest is still queued. A saved order day of a shop that counts as
sales goes into the production sales figures in the same transaction."""
from __future__ import annotations

import logging
import threading
import time
from datetime import date, datetime, timedelta, timezone

from fastapi import HTTPException
from sqlalchemy import func, or_, select, update
from sqlalchemy.orm import Session

from .. import models as m
from ..core.config import get_settings
from ..core.deps import Ctx, audit
from ..engines.common import date_range
from ..models_tiktok import TikTokSyncDay, TikTokSyncJob, TikTokSyncTask
from . import (finance_tiktok_daily, finance_tiktok_sync as sync_service, tiktok_sales, tiktok_shops,
               tiktok_store as store, tiktoday as tt)

log = logging.getLogger(__name__)

# Statements keep arriving after an order is placed: how far past the period they are looked for.
LATE_DAYS = 62
WORKERS = 4
REQUESTS_PER_SECOND = 6  # TikToday allows 10; the rest is left for the screens that read it directly
MAX_ATTEMPTS = 5
RETRY_SECONDS = 30
# The server syncs by itself once a day, from this hour (Vietnam), up to the end of yesterday.
AUTO_HOUR = 6
AUTO_CHECK_SECONDS = 600
# How often days whose data changed are worked out again for the report screens.
PREBUILD_SECONDS = 30
LEASE = timedelta(minutes=30)


class _Throttle:
    """Spaces the requests of all workers evenly."""

    def __init__(self, per_second: float):
        self._gap, self._next, self._lock = 1 / per_second, 0.0, threading.Lock()

    def __call__(self) -> None:
        with self._lock:
            now = time.monotonic()
            at = max(now, self._next)
            self._next = at + self._gap
        time.sleep(at - now)


_throttle = _Throttle(REQUESTS_PER_SECOND)


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _today() -> date:
    return datetime.now(tt.VN_TZ).date()


# ---------------------------------------------------------------- what the screen asks for

def latest(db: Session, ws) -> dict | None:
    job = db.scalar(select(TikTokSyncJob).where(TikTokSyncJob.workspace_id == ws)
                    .order_by(TikTokSyncJob.created_at.desc()).limit(1))
    return view(db, job) if job else None


def view(db: Session, job: TikTokSyncJob) -> dict:
    counts = dict(db.execute(select(TikTokSyncTask.status, func.count()).where(TikTokSyncTask.job_id == job.id)
                             .group_by(TikTokSyncTask.status)).all())
    failed = db.execute(select(TikTokSyncTask.day, TikTokSyncTask.kind, TikTokSyncTask.error)
                        .where(TikTokSyncTask.job_id == job.id, TikTokSyncTask.error != "",
                               TikTokSyncTask.status.in_(("failed", "queued")))
                        .order_by(TikTokSyncTask.status, TikTokSyncTask.day).limit(3)).all()
    return {"id": str(job.id), "status": job.status, "from": job.date_from.isoformat(), "to": job.date_to.isoformat(),
            "total": sum(counts.values()), "done": counts.get("done", 0), "failed": counts.get("failed", 0),
            "errors": [{"day": d.isoformat(), "kind": k, "message": e} for d, k, e in failed],
            "created_at": job.created_at.isoformat(), "finished_at": job.finished_at.isoformat() if job.finished_at else None}


def _running(db: Session, ws) -> TikTokSyncJob | None:
    return db.scalar(select(TikTokSyncJob).where(TikTokSyncJob.workspace_id == ws, TikTokSyncJob.status == "running"))


def start(db: Session, ctx: Ctx, date_from: str, date_to: str, *, refresh: bool = False, auto: bool = False) -> dict:
    """Queue the days of a period. Without ``refresh`` a day already final is not read again."""
    ws = ctx.workspace_id
    days = sync_service._days(date_from, date_to)
    sync_service.lock(db, ws)
    if _running(db, ws):
        raise HTTPException(409, "Đang có lần đồng bộ chạy. Đợi xong hoặc bấm Huỷ rồi thử lại.")
    shops = sync_service.linked_shops(db, ws)
    today = _today()
    last = min(today, date.fromisoformat(days[-1]) + timedelta(days=LATE_DAYS))
    statement_days = date_range(days[0], last.isoformat())

    job = TikTokSyncJob(workspace_id=ws, date_from=date.fromisoformat(days[0]), date_to=date.fromisoformat(days[-1]),
                        status="running", created_by=ctx.user.id, created_at=_now())
    db.add(job)
    db.flush()
    tasks = []
    for shop in shops:
        final = {store.ORDERS: set(), store.BILLS: set()} if refresh else store.final_days(db, ws, shop, days[0], statement_days[-1])
        wanted = [(day, store.ORDERS) for day in days] + [(day, store.BILLS) for day in statement_days]
        todo = [(day, shop, kind) for day, kind in wanted if day not in final[kind]]
        # Nothing to read in the period and every order paid: the statement days after it have nothing to add.
        if all(day > days[-1] for day, _, _ in todo) and not store.open_orders(db, ws, shop, days[0], days[-1]) and not refresh:
            todo = []
        tasks += todo
    # Day by day, so that the first days of the period are complete and saved first.
    order = {store.ORDERS: 0, store.BILLS: 1}
    db.add_all([TikTokSyncTask(workspace_id=ws, job_id=job.id, shop_id=shop, kind=kind, day=date.fromisoformat(day))
                for day, shop, kind in sorted(tasks, key=lambda t: (t[0], t[1], order[t[2]]))])
    if not tasks:
        job.status, job.finished_at = "done", _now()
    audit(db, ctx, "tiktok.finance_sync_start", "tiktok", str(job.id),
          {"from": days[0], "to": days[-1], "shops": len(shops), "tasks": len(tasks), "refresh": refresh,
           **({"auto": True} if auto else {})})
    db.commit()
    return view(db, job)


def cancel(db: Session, ctx: Ctx) -> dict:
    job = _running(db, ctx.workspace_id)
    if job is None:
        raise HTTPException(409, "Không có lần đồng bộ nào đang chạy.")
    job.status, job.finished_at = "cancelled", _now()
    db.execute(update(TikTokSyncTask).where(TikTokSyncTask.job_id == job.id, TikTokSyncTask.status == "queued")
               .values(status="cancelled"))
    audit(db, ctx, "tiktok.finance_sync_cancel", "tiktok", str(job.id), {})
    db.commit()
    return view(db, job)


def resume(db: Session, ctx: Ctx) -> dict:
    """Run again what the last job did not finish."""
    ws = ctx.workspace_id
    sync_service.lock(db, ws)
    job = db.scalar(select(TikTokSyncJob).where(TikTokSyncJob.workspace_id == ws)
                    .order_by(TikTokSyncJob.created_at.desc()).limit(1))
    if job is None or job.status not in ("failed", "cancelled"):
        raise HTTPException(409, "Không có lần đồng bộ dở dang để chạy tiếp.")
    sync_service.linked_shops(db, ws)
    db.execute(update(TikTokSyncTask).where(TikTokSyncTask.job_id == job.id,
                                            TikTokSyncTask.status.in_(("failed", "cancelled")))
               .values(status="queued", attempts=0, error="", run_after=_now()))
    job.status, job.finished_at = "running", None
    audit(db, ctx, "tiktok.finance_sync_resume", "tiktok", str(job.id), {})
    db.commit()
    return view(db, job)


# ---------------------------------------------------------------- the daily sync

def auto_sync(db: Session, now: datetime) -> int:
    """Start the day's sync of every workspace that has synced before. Returns the number of jobs started.

    A workspace is left alone once any job covering yesterday was made today, so a failed or cancelled one is not
    started again. It reads from the 1st of the month before (never further back than what was once synced): days
    already final are skipped by ``start``."""
    now = now.astimezone(tt.VN_TZ)
    if now.hour < AUTO_HOUR:
        return 0
    yesterday = now.date() - timedelta(days=1)
    midnight = now.replace(hour=0, minute=0, second=0, microsecond=0)
    month_before = (yesterday.replace(day=1) - timedelta(days=1)).replace(day=1)
    started = 0
    known = db.execute(select(TikTokSyncDay.workspace_id, func.min(TikTokSyncDay.day))
                       .group_by(TikTokSyncDay.workspace_id)).all()
    for ws, earliest in known:
        first = max(earliest, month_before)
        if first > yesterday or _running(db, ws) or db.scalar(select(TikTokSyncJob.id).where(
                TikTokSyncJob.workspace_id == ws, TikTokSyncJob.created_at >= midnight,
                TikTokSyncJob.date_to >= yesterday).limit(1)):
            continue
        # In the name of whoever synced last, as long as they may still do it.
        member = db.scalar(select(m.Member).outerjoin(
            TikTokSyncJob, (TikTokSyncJob.created_by == m.Member.user_id) & (TikTokSyncJob.workspace_id == ws))
            .where(m.Member.workspace_id == ws, m.Member.role.in_(m.FINANCE_ROLES))
            .order_by(TikTokSyncJob.created_at.desc().nulls_last()).limit(1))
        if member is None:
            continue
        ctx = Ctx(user=db.get(m.User, member.user_id), workspace_id=ws, role=member.role)
        try:
            start(db, ctx, first.isoformat(), yesterday.isoformat(), auto=True)
            started += 1
        except HTTPException as exc:  # e.g. a shop lost its link: tried again at the next check
            db.rollback()
            log.info("TikTok daily sync not started: %s", exc.detail)
    return started


def _schedule(sessions, stop: threading.Event) -> None:
    checked = time.monotonic()
    while not stop.wait(PREBUILD_SECONDS):
        try:
            with sessions() as db:  # not while a sync is rewriting days
                if not db.scalar(select(TikTokSyncJob.id).where(TikTokSyncJob.status == "running").limit(1)):
                    finance_tiktok_daily.prebuild(db)
            if time.monotonic() - checked >= AUTO_CHECK_SECONDS:
                checked = time.monotonic()
                if get_settings().tiktoday_api_key:
                    with sessions() as db:
                        auto_sync(db, _now())
        except Exception:  # noqa: BLE001  try again at the next check
            log.exception("TikTok daily sync")


# ---------------------------------------------------------------- the workers

def claim(db: Session, *, ignore_delay: bool = False) -> int | None:
    ready = TikTokSyncTask.status == "queued"
    if not ignore_delay:
        ready = ready & (TikTokSyncTask.run_after <= _now())
    task = db.scalar(select(TikTokSyncTask)
                     .where(or_(ready, (TikTokSyncTask.status == "running") & (TikTokSyncTask.locked_until < _now())))
                     .order_by(TikTokSyncTask.id).limit(1).with_for_update(skip_locked=True))
    if task is None:
        return None
    task.status, task.attempts, task.locked_until = "running", task.attempts + 1, _now() + LEASE
    db.commit()
    return task.id


def _finish_job(db: Session, job_id) -> None:
    # Read again under the lock: the screen may have cancelled the job since it was loaded.
    job = db.get(TikTokSyncJob, job_id, with_for_update=True, populate_existing=True)
    if job is not None and job.status == "running":
        counts = dict(db.execute(select(TikTokSyncTask.status, func.count()).where(TikTokSyncTask.job_id == job_id)
                                 .group_by(TikTokSyncTask.status)).all())
        if not counts.get("queued") and not counts.get("running"):
            job.status, job.finished_at = "failed" if counts.get("failed") else "done", _now()
    db.commit()


def _nothing_left(db: Session, job: TikTokSyncJob, task: TikTokSyncTask) -> bool:
    """A statement day after the period is pointless once every order of the period has its money."""
    if task.kind != store.BILLS or task.day <= job.date_to:
        return False
    in_period = select(func.count()).select_from(TikTokSyncTask).where(
        TikTokSyncTask.job_id == job.id, TikTokSyncTask.shop_id == task.shop_id, TikTokSyncTask.day <= job.date_to,
        TikTokSyncTask.status != "done", TikTokSyncTask.id != task.id)
    if db.scalar(in_period):
        return False
    return not store.open_orders(db, job.workspace_id, task.shop_id, job.date_from.isoformat(), job.date_to.isoformat())


def _read(kind: str, shop: str, day: str):
    now = datetime.now(tt.VN_TZ).replace(microsecond=0)
    with tt.connect() as client:
        client.throttle = _throttle
        if kind == store.ORDERS:
            return sync_service.read_orders(client, shop, [day], now)[day], now
        since = datetime.fromisoformat(day).replace(tzinfo=tt.VN_TZ)
        until = min(now + timedelta(seconds=1), since + timedelta(days=1))
        bills = sync_service.read_bills(client, shop, int(since.timestamp()), int(until.timestamp()), set(), set())
        return bills.get(day, []), now


def _message(exc: Exception) -> str:
    if isinstance(exc, HTTPException):
        detail = exc.detail
        return str(detail.get("message", detail) if isinstance(detail, dict) else detail)
    if isinstance(exc, tt.TikTodayError):
        return str(exc)
    return "TikToday trả dữ liệu chưa đúng cấu trúc. Chưa lưu ngày này."


def _fail(db: Session, task_id: int, message: str) -> None:
    task = db.get(TikTokSyncTask, task_id, with_for_update=True)
    if task is None or task.status != "running":
        db.commit()
        return
    job = db.get(TikTokSyncJob, task.job_id)
    refused = message.startswith(("401 ·", "403 ·"))  # the key or the plan: every other task would be refused too
    if job.status != "running":
        task.status = "cancelled"
    elif task.attempts >= MAX_ATTEMPTS or refused:
        task.status = "failed"
    else:
        task.status, task.run_after = "queued", _now() + timedelta(seconds=RETRY_SECONDS * task.attempts)
    task.error, task.locked_until = message[:500], None
    if refused:
        db.execute(update(TikTokSyncTask).where(TikTokSyncTask.job_id == task.job_id, TikTokSyncTask.status == "queued")
                   .values(status="failed", error=message[:500]))
    db.flush()
    _finish_job(db, task.job_id)


def run(sessions, task_id: int) -> None:
    with sessions() as db:
        task = db.get(TikTokSyncTask, task_id)
        if task is None:
            return
        job = db.get(TikTokSyncJob, task.job_id)
        ws, shop, kind, day, job_id = task.workspace_id, task.shop_id, task.kind, task.day.isoformat(), task.job_id
        if job.status != "running":
            task.status = "cancelled"
            db.commit()
            return
        if not any(s["shop_id"] == shop and s["linked"] for s in tiktok_shops.active(db, ws)):
            task.status, task.error = "failed", "Shop đã tắt, gỡ hoặc mất liên kết."
            db.flush()
            _finish_job(db, job_id)
            return
        if _nothing_left(db, job, task):
            task.status, task.error = "done", ""
            db.flush()
            _finish_job(db, job_id)
            return
    try:
        data, at = _read(kind, shop, day)
        with sessions() as db:
            task = db.get(TikTokSyncTask, task_id, with_for_update=True)
            if task is None or task.status != "running":
                return
            if kind == store.ORDERS:
                store.save_orders(db, ws, shop, day, data, at)
                tiktok_sales.write_saved_day(db, ws, shop, day, at, db.get(TikTokSyncJob, job_id).created_by)
            else:
                store.save_bills(db, ws, shop, day, data, at)
            task.status, task.error, task.locked_until = "done", "", None
            db.flush()
            _finish_job(db, job_id)
    except Exception as exc:  # noqa: BLE001  whatever went wrong is written on the task, the worker keeps running
        if not isinstance(exc, (HTTPException, tt.TikTodayError)):
            log.exception("TikTok sync task %s failed", task_id)
        with sessions() as db:
            _fail(db, task_id, _message(exc))


def drain(sessions, *, limit: int = 100_000) -> int:
    """Run every queued task now, one after another (tests and scripts)."""
    done = 0
    while done < limit:
        with sessions() as db:
            task_id = claim(db, ignore_delay=True)
        if task_id is None:
            break
        run(sessions, task_id)
        done += 1
    return done


def _work(sessions, stop: threading.Event) -> None:
    while not stop.is_set():
        try:
            with sessions() as db:
                task_id = claim(db)
            if task_id is None:
                stop.wait(2)
            else:
                run(sessions, task_id)
        except Exception:  # noqa: BLE001  e.g. the database restarting: wait and go on
            log.exception("TikTok sync worker")
            stop.wait(10)


def requeue(sessions) -> None:
    """Tasks interrupted by the last shutdown go back to the queue."""
    with sessions() as db:
        db.execute(update(TikTokSyncTask).where(TikTokSyncTask.status == "running")
                   .values(status="queued", locked_until=None))
        db.commit()


def start_workers(sessions) -> threading.Event:
    """Called once when the app starts."""
    requeue(sessions)
    stop = threading.Event()
    for n in range(WORKERS):
        threading.Thread(target=_work, args=(sessions, stop), name=f"tiktok-sync-{n}", daemon=True).start()
    threading.Thread(target=_schedule, args=(sessions, stop), name="tiktok-sync-daily", daemon=True).start()
    return stop
