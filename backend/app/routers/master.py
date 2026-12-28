"""Master data: unit costs, cost structures (sale units) and workspace settings."""
from __future__ import annotations

from base64 import b64encode
from typing import Any, Literal

from fastapi import APIRouter, Depends, HTTPException, Query, UploadFile
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from .. import models as m
from ..core.db import get_db
from ..core.deps import Ctx, audit, finance_ctx
from ..engines.variant_cost import resolve, validate_structure
from ..engines import cogs_analysis, finance_alerts
from ..services import finance, finance_cogs, finance_settings
from .pnl import _period

router = APIRouter(tags=["master-data"])


# ---- unit costs ---------------------------------------------------------------------------------

class UnitCostIn(BaseModel):
    key: str = Field(min_length=1, max_length=100)
    cost: int = Field(ge=0, le=100_000_000)
    note: str = ""


class PriceChange(UnitCostIn):
    row: int
    previous: UnitCostIn | None
    structured: bool


class PriceBatch(BaseModel):
    changes: list[PriceChange] = Field(min_length=1, max_length=cogs_analysis.MAX_ROWS)


@router.get("/costs/analysis")
def cost_report(date_from: str, date_to: str, ctx: Ctx = Depends(finance_ctx), db: Session = Depends(get_db)):
    return finance_cogs.report(db, ctx.workspace_id, *_period(date_from, date_to))


@router.get("/costs/template")
def cost_template(ctx: Ctx = Depends(finance_ctx)):
    return {"file": b64encode(cogs_analysis.template()).decode("ascii")}


@router.post("/costs/preview")
def preview_price(body: UnitCostIn, date_from: str, date_to: str, ctx: Ctx = Depends(finance_ctx),
                  db: Session = Depends(get_db)):
    return finance_cogs.preview(db, ctx.workspace_id, [{"row": 1, **body.model_dump()}], *_period(date_from, date_to))


@router.post("/costs/import/preview")
def preview_prices(file: UploadFile, date_from: str, date_to: str, ctx: Ctx = Depends(finance_ctx),
                   db: Session = Depends(get_db)):
    start, end = _period(date_from, date_to)
    if not (file.filename or "").lower().endswith(".xlsx"):
        raise HTTPException(422, "Chỉ nhận file Excel .xlsx theo mẫu giá vốn.")
    content = file.file.read(4_194_305)
    if len(content) > 4_194_304:
        raise HTTPException(413, "File vượt quá 4 MB. Hãy tách thành nhiều file.")
    try:
        records = cogs_analysis.read_sheet(content)
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc
    except Exception as exc:
        raise HTTPException(422, "Không đọc được dữ liệu. Hãy kiểm tra file Excel.") from exc
    return finance_cogs.preview(db, ctx.workspace_id, records, start, end, sheet=True)


@router.post("/costs/import/commit")
def save_prices(body: PriceBatch, ctx: Ctx = Depends(finance_ctx), db: Session = Depends(get_db)):
    return finance_cogs.commit(db, ctx, [c.model_dump() for c in body.changes])


@router.get("/costs/unit")
def list_unit_costs(ctx: Ctx = Depends(finance_ctx), db: Session = Depends(get_db)):
    rows = db.scalars(select(m.UnitCost).where(m.UnitCost.workspace_id == ctx.workspace_id).order_by(m.UnitCost.key))
    return [{"key": r.key, "cost": r.cost, "note": r.note} for r in rows]


@router.put("/costs/unit")
def upsert_unit_cost(body: UnitCostIn, ctx: Ctx = Depends(finance_ctx), db: Session = Depends(get_db)):
    row = db.scalar(select(m.UnitCost).where(m.UnitCost.workspace_id == ctx.workspace_id, m.UnitCost.key == body.key))
    if row:
        row.cost, row.note = body.cost, body.note
    else:
        db.add(m.UnitCost(workspace_id=ctx.workspace_id, key=body.key, cost=body.cost, note=body.note))
    audit(db, ctx, "unit_cost.upsert", "unit_cost", body.key, {"cost": body.cost})
    db.commit()
    return {"key": body.key, "cost": body.cost, "note": body.note}


@router.delete("/costs/unit/{key}", status_code=204)
def delete_unit_cost(key: str, ctx: Ctx = Depends(finance_ctx), db: Session = Depends(get_db)):
    row = db.scalar(select(m.UnitCost).where(m.UnitCost.workspace_id == ctx.workspace_id, m.UnitCost.key == key))
    if not row:
        raise HTTPException(404, "Không tìm thấy.")
    db.delete(row)
    audit(db, ctx, "unit_cost.delete", "unit_cost", key)
    db.commit()


# ---- cost structures ----------------------------------------------------------------------------

class StructureIn(BaseModel):
    parent_code: str = Field(min_length=3, max_length=40)
    name: str = ""
    structure: dict[str, Any]


class ResolveIn(BaseModel):
    parent_code: str
    sku_text: str = ""
    quantity: int = Field(default=1, ge=1, le=100_000)
    structure: dict[str, Any] | None = None  # optional: test an unsaved structure


@router.get("/costs/structures")
def list_structures(ctx: Ctx = Depends(finance_ctx), db: Session = Depends(get_db)):
    rows = db.scalars(select(m.CostStructure).where(m.CostStructure.workspace_id == ctx.workspace_id).order_by(m.CostStructure.parent_code))
    return [{"parent_code": r.parent_code, "name": r.name, "structure": r.structure, "updated_at": r.updated_at} for r in rows]


@router.post("/costs/validate")
def validate(body: StructureIn, ctx: Ctx = Depends(finance_ctx)):
    errs = validate_structure(body.structure)
    return {"ok": not errs, "errors": errs}


@router.put("/costs/structures")
def upsert_structure(body: StructureIn, ctx: Ctx = Depends(finance_ctx), db: Session = Depends(get_db)):
    code = body.parent_code.strip().upper()
    errs = validate_structure(body.structure)
    if errs:
        raise HTTPException(422, {"message": "Cấu trúc giá vốn không hợp lệ.", "errors": errs})
    row = db.scalar(select(m.CostStructure).where(m.CostStructure.workspace_id == ctx.workspace_id, m.CostStructure.parent_code == code))
    if row:
        row.structure, row.name = body.structure, body.name
    else:
        db.add(m.CostStructure(workspace_id=ctx.workspace_id, parent_code=code, name=body.name, structure=body.structure))
    audit(db, ctx, "cost_structure.upsert", "cost_structure", code)
    db.commit()
    return {"parent_code": code, "name": body.name, "structure": body.structure}


@router.delete("/costs/structures/{parent_code}", status_code=204)
def delete_structure(parent_code: str, ctx: Ctx = Depends(finance_ctx), db: Session = Depends(get_db)):
    row = db.scalar(select(m.CostStructure).where(m.CostStructure.workspace_id == ctx.workspace_id,
                                                  m.CostStructure.parent_code == parent_code.upper()))
    if not row:
        raise HTTPException(404, "Không tìm thấy.")
    db.delete(row)
    audit(db, ctx, "cost_structure.delete", "cost_structure", parent_code)
    db.commit()


@router.post("/costs/resolve")
def resolve_cost(body: ResolveIn, ctx: Ctx = Depends(finance_ctx), db: Session = Depends(get_db)):
    """Audit one SKU text: which rule matched, the price per sale unit and the item counts."""
    code = body.parent_code.strip().upper()
    structure = body.structure
    if structure is None:
        row = db.scalar(select(m.CostStructure).where(m.CostStructure.workspace_id == ctx.workspace_id, m.CostStructure.parent_code == code))
        structure = row.structure if row else None
    return resolve(structure, body.sku_text, body.quantity, parent_code=code)


# ---- settings -----------------------------------------------------------------------------------

ENUMS = {"allocation": ("gmv", "equal"), "taxPolicyScope": ("auto", "all", "off"), "feeVatMode": ("included", "excluded"),
         "taxTreatment": ("settlement", "reserve"), "adsSource": ("auto", "imported", "video", "live", "manual"),
         "agencyBase": ("net-sales", "post-fees")}
PERCENTS = {"returnRate", "opsRate", "adsVat", "agencyRate", "returnCostRecovery", "adsVatRate", "tiktokExpenseShare"}


@router.get("/settings")
def get_all_settings(ctx: Ctx = Depends(finance_ctx), db: Session = Depends(get_db)):
    return finance.get_settings(db, ctx.workspace_id)


class Rule(BaseModel, extra="forbid"):
    enabled: bool = Field(strict=True)
    threshold: float = Field(strict=True, allow_inf_nan=False)
    channels: list[Literal["tiktok", "shopee", "retail"]] = Field(min_length=1, max_length=3)
    severity: Literal["info", "warning", "danger"]


class RuleUpdate(BaseModel, extra="forbid"):
    rules: dict[str, Rule]
    expected: dict[str, Rule]


@router.get("/settings/finance/alerts")
def check_rules(date_from: str, date_to: str, ctx: Ctx = Depends(finance_ctx), db: Session = Depends(get_db)):
    return finance_settings.check(db, ctx.workspace_id, *_period(date_from, date_to))


@router.put("/settings/finance/alerts")
def save_rules(body: RuleUpdate, ctx: Ctx = Depends(finance_ctx), db: Session = Depends(get_db)):
    if not body.rules or not body.rules.keys() <= finance_alerts.METRICS.keys():
        raise HTTPException(422, "Chọn ít nhất một chỉ số tài chính hợp lệ.")
    for key, rule in body.rules.items():
        channels = set(rule.channels)
        if not channels.issubset(finance_alerts.METRICS[key][2]) or len(channels) != len(rule.channels):
            raise HTTPException(422, "Kênh áp dụng không phù hợp hoặc bị trùng.")
        if not (0 <= rule.threshold <= 100):
            raise HTTPException(422, "Ngưỡng cảnh báo phải từ 0 đến 100%.")
    return finance_settings.update(db, ctx, finance_settings.RULES, body.model_dump()["rules"], body.model_dump()["expected"])


@router.get("/settings/finance/history")
def setting_history(offset: int = Query(0, ge=0), ctx: Ctx = Depends(finance_ctx), db: Session = Depends(get_db)):
    return finance_settings.history(db, ctx.workspace_id, offset)


@router.put("/settings/{key}")
def put_settings(key: str, body: dict[str, Any], ctx: Ctx = Depends(finance_ctx), db: Session = Depends(get_db)):
    if key not in finance.DEFAULT_SETTINGS:
        raise HTTPException(404, "Nhóm thiết lập không tồn tại.")
    allowed = set(finance.DEFAULT_SETTINGS[key])
    clean = {k: v for k, v in body.items() if k in allowed}
    for k, v in clean.items():
        if isinstance(finance.DEFAULT_SETTINGS[key][k], (int, float)) and not isinstance(v, (int, float)):
            raise HTTPException(422, f"{k} phải là số.")
        if isinstance(v, (int, float)) and v < 0:
            raise HTTPException(422, f"{k} không được âm.")
    for k, v in clean.items():
        if k in ENUMS and v not in ENUMS[k]:
            raise HTTPException(422, f"{k} chỉ nhận: {', '.join(ENUMS[k])}.")
        if k in PERCENTS and not (0 <= float(v) <= 100):
            raise HTTPException(422, f"{k} phải trong khoảng 0..100.")
    expected = body.get("_expected")
    if expected is not None and not isinstance(expected, dict):
        raise HTTPException(422, "Giá trị đối chiếu không hợp lệ.")
    return finance_settings.update(db, ctx, key, clean, expected)
