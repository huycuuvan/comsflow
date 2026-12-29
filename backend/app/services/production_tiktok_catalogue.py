"""Production SKUs (code, colour, size) from the product list of the TikTok shops.

Preview first, then create what is missing. An existing SKU is never changed, and no stock is taken: TikTok knows what it
offers for sale, not what is in the warehouse."""
from __future__ import annotations

import uuid
from collections import Counter

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..core.deps import Ctx, audit
from ..engines import production as eng, production_sales as sales
from ..models_production import SalesLine
from . import production as svc, tiktok_sales, tiktok_shops, tiktoday
from .production import bad
from .production_imports import get_color_maps

KIND = "tiktok_catalogue"
STALE = "Bản xem trước đã quá lâu. Lấy sản phẩm lại."


def _identity(code: str, color: str, size: str) -> tuple[str, str, str]:
    return eng.code_of(code), eng.color_key(color), size


def preview(db: Session, ctx: Ctx) -> dict:
    ws = ctx.workspace_id
    shops = tiktok_sales.counted(db, ws)
    if not shops:
        bad("Chưa có shop nào được tính số bán. Bật “Tính số bán” ở Kênh bán / Shop / Sàn.")
    maps, mapping = get_color_maps(db, ws), tiktok_shops.product_codes(db, ws)
    have = set(svc.variant_map(db, ws))
    sold = {_identity(code, color, size) for code, color, size in db.execute(
        select(SalesLine.product_code, SalesLine.color, SalesLine.size)
        .where(SalesLine.workspace_id == ws, SalesLine.active.is_(True), SalesLine.kind == "single").distinct())}
    found: dict[tuple, dict] = {}
    present: set[tuple] = set()
    sizes, no_code, no_color, products = Counter(), [], 0, 0
    with tiktoday.connect() as client:
        for shop in shops:
            for product in client.all_products(shop["shop_id"], status="ACTIVATE"):
                products += 1
                detail = client.product(shop["shop_id"], str(product["id"]))
                rows = tiktoday.variant_rows(detail, maps, set(), mapping)
                if rows and not rows[0]["code"]:
                    no_code.append(str(detail.get("title") or product["id"])[:200])
                    continue
                for row in rows:
                    color, size = row["color"].strip(), row["size"]
                    if size not in eng.SIZES:
                        sizes[size if size and size != sales.UNKNOWN_SIZE else "không rõ"] += 1
                    elif not color or color == sales.UNKNOWN_COLOR or len(color) > 200:
                        no_color += 1
                    else:
                        key = _identity(row["code"], color, size)
                        if key in have:
                            present.add(key)
                        else:
                            found.setdefault(key, {"code": key[0], "color": color, "size": size,
                                                   "name": str(detail.get("title") or "")[:300], "sold": key in sold})
    items = sorted(found.values(), key=lambda i: (i["code"], i["color"], eng.SIZES.index(i["size"])))
    p = svc.create_preview(db, ctx, KIND, {"items": items})
    by_code: dict[str, Counter] = {}
    for item in items:
        by_code.setdefault(item["code"], Counter()).update(total=1, sold=int(item["sold"]))
    return {"id": str(p.id), "products": products, "new": len(items), "new_sold": sum(i["sold"] for i in items),
            "existing": len(present), "codes": [{"code": code, "new": n["total"], "sold": n["sold"]} for code, n in by_code.items()],
            "no_code": no_code, "no_color": no_color, "sizes_skipped": dict(sizes)}


def confirm(db: Session, ctx: Ctx, preview_id: uuid.UUID, *, include_unsold: bool) -> dict:
    p = svc.load_preview(db, ctx, preview_id, KIND)
    if p.status == "done":
        return {**p.body["result"], "replayed": True}
    svc.check_fresh(p, STALE)
    svc.lock(db, f"prd-catalog:{ctx.workspace_id}")
    have = set(svc.variant_map(db, ctx.workspace_id))
    created = 0
    for item in p.body["items"]:
        key = _identity(item["code"], item["color"], item["size"])
        if key in have or not (include_unsold or item["sold"]):
            continue
        svc.create_variant(db, ctx, item["code"], item["color"], item["size"], name=item["name"])
        have.add(key)
        created += 1
    result = {"created": created}
    svc.finish_preview(p, result)
    audit(db, ctx, "production.tiktok_catalogue", "production_sku", "", {**result, "include_unsold": include_unsold})
    return {**result, "replayed": False}
