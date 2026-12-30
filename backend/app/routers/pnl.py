"""Live P&L per channel and the cross-channel overview (FR-RPT-01)."""
from __future__ import annotations

import gc
import gzip
import json
from datetime import date as date_cls, datetime, timedelta, timezone

from fastapi import APIRouter, Depends, HTTPException, Path, Query, Request, Response
from fastapi.encoders import jsonable_encoder
from sqlalchemy.orm import Session

from ..core.db import get_db
from ..core.deps import Ctx, finance_ctx
from ..services import (finance, finance_cache, finance_costs, finance_orders, finance_returns, finance_shopee,
                        finance_tiktok_daily, finance_tiktok_detail, finance_tiktok_sync, tiktok_queue)

router = APIRouter(prefix="/pnl", tags=["pnl"])


def _period(date_from: str, date_to: str) -> tuple[str, str]:
    try:
        a, b = date_cls.fromisoformat(date_from), date_cls.fromisoformat(date_to)
    except ValueError:
        raise HTTPException(422, "Ngày không hợp lệ (định dạng YYYY-MM-DD).")
    if a > b:
        raise HTTPException(422, "Ngày bắt đầu phải trước ngày kết thúc.")
    if (b - a).days > 400:
        raise HTTPException(422, "Kỳ báo cáo tối đa 400 ngày.")
    return a.isoformat(), b.isoformat()


def slim(report: dict, max_rows: int = 300) -> dict:
    """Keep payloads small for the UI: cap long detail lists but keep totals untouched."""
    out = dict(report)
    if report.get("channel") == "tiktok" and report["quality"]["ads_missing"]:
        def provisional(row):
            return {key: None if key.startswith("profit") or key == "avgProfit" else value
                    for key, value in row.items()}
        out["total"] = provisional(report["total"])
        out["daily"] = [provisional(day) for day in report["daily"]]
    for k in ("orders", "detail"):
        if isinstance(out.get(k), list) and len(out[k]) > max_rows:
            out[k + "_truncated"] = len(out[k])
            out[k] = out[k][:max_rows]
    if "quality" in out and isinstance(out["quality"], dict):
        q = dict(out["quality"])
        for k in ("missingCostDetails", "comboReviewDetails"):
            if isinstance(q.get(k), list):
                q[k] = q[k][:100]
        out["quality"] = q
    return out


def _large(request: Request, db: Session, key: tuple, build, moment: str = "") -> Response:
    """For answers holding every order of a period: the same JSON FastAPI would send, without first copying the whole
    structure value by value, and with garbage collection put off until it is done (it would run over and over). The
    compressed answer is kept until the data changes."""
    def compressed() -> bytes:
        collecting = gc.isenabled()
        gc.disable()
        try:
            body = json.dumps(build(), ensure_ascii=False, allow_nan=False, separators=(",", ":"), default=jsonable_encoder)
            return gzip.compress(body.encode(), 1)
        finally:
            if collecting:
                gc.enable()

    body = finance_cache.remember(db, key, compressed, moment)
    if "gzip" in request.headers.get("accept-encoding", ""):
        return Response(body, media_type="application/json", headers={"Content-Encoding": "gzip", "Vary": "Accept-Encoding"})
    return Response(gzip.decompress(body), media_type="application/json")


@router.get("/overview")
def overview(date_from: str, date_to: str, channels: str | None = None, detail: bool = False,
             ctx: Ctx = Depends(finance_ctx), db: Session = Depends(get_db)):
    a, b = _period(date_from, date_to)
    ch = [c for c in (channels or "").split(",") if c] or None
    res = finance.overview(db, ctx.workspace_id, a, b, ch)
    finance.hide_incomplete_totals(res)
    for k, report in res["reports"].items():
        item = slim(report)
        res["reports"][k] = item if detail else {key: item[key] for key in ("daily", "warnings", "through") if key in item}
    return res


@router.get("/tiktok")
def tiktok(request: Request, date_from: str, date_to: str, automatic_only: bool = False, compact: bool = False,
           ctx: Ctx = Depends(finance_ctx), db: Session = Depends(get_db)):
    a, b = _period(date_from, date_to)
    ws = ctx.workspace_id
    if automatic_only and compact:
        finance_tiktok_daily.prepare(db, ws, a, b)
    return _large(request, db, ("tiktok", ws, a, b, automatic_only, compact), lambda: slim(
        finance.tiktok_report(db, ws, a, b, automatic_only=automatic_only, fee_detail=automatic_only, compact=compact)))


@router.get("/tiktok/fee-lines")
def tiktok_fee_lines(date_from: str, date_to: str, group: str = Query(pattern="^(fee|shipping|adjust)$"),
                     name: str = Query(max_length=200), q: str = Query("", max_length=64), high: bool = False,
                     page: int = Query(1, ge=1, le=100_000), size: int = Query(50, ge=1, le=200),
                     ctx: Ctx = Depends(finance_ctx), db: Session = Depends(get_db)):
    return finance_tiktok_detail.fee_lines(db, ctx.workspace_id, *_period(date_from, date_to), group, name,
                                           search=q.strip(), high_only=high, number=page, size=size)


@router.get("/tiktok/product-lines")
def tiktok_product_lines(date_from: str, date_to: str, code: str = Query(max_length=200), q: str = Query("", max_length=64),
                         page: int = Query(1, ge=1, le=100_000), size: int = Query(50, ge=1, le=200),
                         ctx: Ctx = Depends(finance_ctx), db: Session = Depends(get_db)):
    return finance_tiktok_detail.product_lines(db, ctx.workspace_id, *_period(date_from, date_to), code,
                                               search=q.strip().lower(), number=page, size=size)


@router.get("/tiktok/sync")
def tiktok_synced(date_from: str, date_to: str, detail: bool = False,
                  ctx: Ctx = Depends(finance_ctx), db: Session = Depends(get_db)):
    return finance_tiktok_sync.report(db, ctx.workspace_id, *_period(date_from, date_to), detail=detail)


@router.post("/tiktok/sync")
def sync_tiktok(date_from: str, date_to: str, ctx: Ctx = Depends(finance_ctx), db: Session = Depends(get_db)):
    return finance_tiktok_sync.sync(db, ctx, *_period(date_from, date_to))


@router.post("/tiktok/sync/payouts")
def sync_tiktok_payouts(date_from: str, date_to: str, ctx: Ctx = Depends(finance_ctx), db: Session = Depends(get_db)):
    return finance_tiktok_sync.sync_payouts(db, ctx, *_period(date_from, date_to))


@router.get("/tiktok/sync/statements")
def tiktok_synced_statements(date_from: str, date_to: str, ctx: Ctx = Depends(finance_ctx),
                             db: Session = Depends(get_db)):
    return finance_tiktok_sync.settlement(db, ctx.workspace_id, *_period(date_from, date_to))


@router.get("/tiktok/sync/orders")
def tiktok_synced_orders(date_from: str, date_to: str, page: int = Query(1, ge=1, le=100_000),
                         size: int = Query(50, ge=1, le=200), q: str = Query("", max_length=40),
                         state: str = Query("", pattern="^(|settled|pending|excluded|missing)$"),
                         ctx: Ctx = Depends(finance_ctx), db: Session = Depends(get_db)):
    return finance_tiktok_sync.orders_page(db, ctx.workspace_id, *_period(date_from, date_to), page=page, size=size,
                                           search=q.strip(), state=state)


@router.get("/tiktok/sync/job")
def sync_job(ctx: Ctx = Depends(finance_ctx), db: Session = Depends(get_db)):
    return tiktok_queue.latest(db, ctx.workspace_id)


@router.post("/tiktok/sync/job")
def start_sync_job(date_from: str, date_to: str, refresh: bool = False, ctx: Ctx = Depends(finance_ctx),
                   db: Session = Depends(get_db)):
    return tiktok_queue.start(db, ctx, *_period(date_from, date_to), refresh=refresh)


@router.post("/tiktok/sync/job/cancel")
def cancel_sync_job(ctx: Ctx = Depends(finance_ctx), db: Session = Depends(get_db)):
    return tiktok_queue.cancel(db, ctx)


@router.post("/tiktok/sync/job/resume")
def resume_sync_job(ctx: Ctx = Depends(finance_ctx), db: Session = Depends(get_db)):
    return tiktok_queue.resume(db, ctx)


@router.get("/tiktok/orders")
def tiktok_orders(request: Request, date_from: str, date_to: str, ctx: Ctx = Depends(finance_ctx),
                  db: Session = Depends(get_db)):
    a, b = _period(date_from, date_to)
    ws = ctx.workspace_id
    return _large(request, db, ("orders", ws, a, b), lambda: finance_orders.report(db, ws, a, b))


@router.get("/tiktok/orders/stats")
def tiktok_order_stats(request: Request, date_from: str, date_to: str, ctx: Ctx = Depends(finance_ctx),
                       db: Session = Depends(get_db)):
    a, b = _period(date_from, date_to)
    ws = ctx.workspace_id
    # "Today" is compared with the same time yesterday, so its answer also changes by the minute.
    now = datetime.now(timezone(timedelta(hours=7)))
    moment = now.strftime("%H:%M") if b >= now.date().isoformat() else ""
    return _large(request, db, ("stats", ws, a, b), lambda: finance_orders.stats(db, ws, a, b), moment)


@router.get("/tiktok/returns")
def tiktok_returns(date_from: str, date_to: str, basis: str = Query("placed", pattern="^(placed|event)$"),
                   ctx: Ctx = Depends(finance_ctx), db: Session = Depends(get_db)):
    return finance_returns.report(db, ctx, *_period(date_from, date_to), basis)


@router.get("/tiktok/costs")
def tiktok_costs(date_from: str, date_to: str, ctx: Ctx = Depends(finance_ctx), db: Session = Depends(get_db)):
    return finance_costs.report(db, ctx.workspace_id, *_period(date_from, date_to))


@router.get("/tiktok/costs/statements")
def cost_statements(date_from: str, date_to: str, ctx: Ctx = Depends(finance_ctx), db: Session = Depends(get_db)):
    return finance_costs.statements(db, ctx.workspace_id, *_period(date_from, date_to))


@router.get("/tiktok/costs/statements/{statement_id}")
def cost_transactions(statement_id: str = Path(pattern=r"^[0-9]{1,32}$"), shop_id: str = Query(pattern=r"^[0-9]{1,32}$"),
                      detail: bool = False, ctx: Ctx = Depends(finance_ctx), db: Session = Depends(get_db)):
    return finance_costs.transactions(db, ctx.workspace_id, shop_id, statement_id, detail=detail)


@router.get("/shopee/analysis")
def shopee_analysis(date_from: str, date_to: str, ctx: Ctx = Depends(finance_ctx), db: Session = Depends(get_db)):
    return finance_shopee.report(db, ctx.workspace_id, *_period(date_from, date_to))


@router.get("/shopee")
def shopee(date_from: str, date_to: str, ctx: Ctx = Depends(finance_ctx), db: Session = Depends(get_db)):
    a, b = _period(date_from, date_to)
    return slim(finance.shopee_report(db, ctx.workspace_id, a, b))


@router.get("/retail")
def retail(date_from: str, date_to: str, ctx: Ctx = Depends(finance_ctx), db: Session = Depends(get_db)):
    a, b = _period(date_from, date_to)
    return finance.retail_report(db, ctx.workspace_id, a, b)
