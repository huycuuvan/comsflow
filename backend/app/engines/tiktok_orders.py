"""Order velocity on TikTok settlement dates. An absent day is not a zero."""
import re
from collections import Counter, defaultdict
from datetime import date, datetime, timedelta

from .common import norm
from .production_sales import (UNKNOWN_CODE, UNKNOWN_COLOR, UNKNOWN_SIZE, VN_TZ, classify_variation,
                               order_code, whole_number)
from .variant_cost import bundle_qty_info

UNKNOWN = "Chưa xác định"


def status(qty, previous):
    if not previous:
        return "new" if qty else "pending"
    if not qty:
        return "stopped"
    delta = (qty - previous) * 100
    if delta >= 30 * previous:
        return "surge"
    if delta >= 10 * previous:
        return "up"
    if delta <= -30 * previous:
        return "drop"
    if delta <= -10 * previous:
        return "down"
    return "steady"


def days_before(day, count):
    return date.fromordinal(max(1, day.toordinal() - count))


def analyze(report, history, start, end, today):
    span = max(0, (end - start).days + 1)
    before = days_before(start, span).isoformat()
    first = start.isoformat()
    past = {d["date"] for d in history["dates"] if before <= d["date"] < first}
    current = {d["date"]: d for d in report["daily"]}
    comparable = bool(span and len(past) == span == len(current) and end < today)
    ads_days = set(report.get("ads", {}).get("covered_days", []))
    complete_ads = bool(current) and current.keys() <= ads_days
    previous = Counter()
    unknown_qty = set()
    units = defaultdict(Counter)
    for row in history["detail"]:
        if not row["isActive"]:
            continue
        code = row["family"] if row["family"] and row["family"] != "UNKNOWN" else UNKNOWN
        units[code][row["date"]] += row["lineQty"]
        if row["date"] in past:
            previous[code] += row["lineQty"]
            if not row["lineQty"]:
                unknown_qty.add(code)

    products = {p["code"]: p for p in report["productAnalysis"]["products"] if not p["manual"]}
    totals = Counter()
    missing_ids = 0
    result = []
    for code in sorted(products.keys() | previous.keys()):
        product = products.get(code, {})
        colors, sizes = Counter(), Counter()
        lines = []
        for row in product.get("lines", []):
            n, day = row["qty"], row["date"]
            totals[day] += n
            units[code][day] += n
            if not n and row.get("sold", True):
                unknown_qty.add(code)
            if not row["order"]:
                missing_ids += 1
            color, size = classify_variation(code, row["sku"])
            if size != UNKNOWN_SIZE:
                sizes[size] += n
                if color != UNKNOWN_COLOR:
                    colors[color] += n
            lines.append({"date": day, "order": row["order"], "sku": row["sku"],
                          "qty": n, "revenue": round(row["revenue"])})
        qty, prev = product.get("qty", 0), previous[code]
        valid = comparable and code != UNKNOWN and code not in unknown_qty
        profit = product.get("profit") if complete_ads else None
        result.append({
            "code": code, "qty": qty, "previous": prev, "orders": product.get("orders", 0),
            "status": status(qty, prev) if valid else "pending",
            "growth": (qty - prev) / prev if valid and prev else None,
            "colors": colors, "sizes": sizes, "byDay": units[code], "lines": lines,
            "profit": round(profit) if profit is not None else None,
            "revenue": round(product["revenue"]) if product else None,
            "cogs": round(product["cogs"]) if product.get("cogs") is not None else None,
        })

    orders = {d["date"]: d["orders"] for d in report["productAnalysis"]["trend"]}
    daily = []
    for i in range(span):
        key = (start + timedelta(days=i)).isoformat()
        row = current.get(key)
        daily.append({"date": key, "orders": orders.get(key), "qty": totals[key] if row else None,
                      "shirts": row["shirts"] if row else None, "gmv": round(row["gmv"]) if row else None})
    return {
        "daily": daily, "products": sorted(result, key=lambda p: -p["qty"]),
        "covered": len(current), "previousCovered": len(past), "previousFrom": before,
        "comparable": comparable, "inProgress": bool(span and end == today),
        "history": sorted({d["date"] for d in history["dates"]} | current.keys()),
        "missingIds": missing_ids, "missingQtyCodes": len(unknown_qty),
    }


# Only known province names leave the engine. Keep old names for historical orders.
_REGIONS = {
    "Bắc": "Hà Nội|Hải Phòng|Bắc Ninh|Phú Thọ|Hưng Yên|Quảng Ninh|Ninh Bình|Thái Nguyên|Lào Cai|"
           "Tuyên Quang|Sơn La|Lạng Sơn|Cao Bằng|Lai Châu|Điện Biên|Hà Giang|Bắc Kạn|Yên Bái|Hòa Bình|"
           "Bắc Giang|Vĩnh Phúc|Hải Dương|Thái Bình|Hà Nam|Nam Định",
    "Trung": "Thanh Hóa|Nghệ An|Hà Tĩnh|Quảng Bình|Quảng Trị|Huế|Đà Nẵng|Quảng Nam|Quảng Ngãi|Bình Định|"
             "Phú Yên|Khánh Hòa|Ninh Thuận|Bình Thuận|Kon Tum|Gia Lai|Đắk Lắk|Đắk Nông|Lâm Đồng",
    "Nam": "Hồ Chí Minh|Đồng Nai|Bình Dương|Bình Phước|Tây Ninh|Bà Rịa - Vũng Tàu|Long An|Tiền Giang|"
           "Bến Tre|Trà Vinh|Vĩnh Long|Đồng Tháp|An Giang|Kiên Giang|Cần Thơ|Hậu Giang|Sóc Trăng|Bạc Liêu|Cà Mau",
}


def _key(name):
    return re.sub(r"[^A-Z]", "", norm(name))


_PLACES = {_key(name): (region, name) for region, names in _REGIONS.items() for name in names.split("|")}
_ALIASES = {"HCM": "HOCHIMINH", "THUATHIENHUE": "HUE", "DACLAC": "DAKLAK", "DAKLAC": "DAKLAK"}


def _province(order):
    address = order.get("recipient_address") or {}
    if not isinstance(address, dict):
        return None, None
    candidates = [address.get("province"), address.get("state")]
    for area in address.get("district_info") or []:
        if isinstance(area, dict) and _key(area.get("address_level_name") or area.get("level_name") or "") in (
            "PROVINCE", "STATE", "CITY", "TINH", "THANHPHO", "TINHTHANHPHO", "TINHTHANH", "PROVINCECITY",
        ):
            candidates.append(area.get("address_name") or area.get("name"))
        elif isinstance(area, dict) and str(area.get("address_level")) in ("1", "L1"):
            candidates.append(area.get("address_name"))
    for name in candidates:
        if isinstance(name, str):
            key = re.sub(r"^(THANHPHO|TINH|TP)|(?:PROVINCE|CITY)$", "", _key(name))
            if key in _ALIASES:
                key = _ALIASES[key]
            if key in _PLACES:
                return _PLACES[key]
    return None, None


_PAID = {"AWAITING_SHIPMENT", "PARTIALLY_SHIPPING", "AWAITING_COLLECTION", "IN_TRANSIT", "DELIVERED", "COMPLETED"}
_EXCLUSIONS = {"CANCELLED": "cancelled", "CANCELED": "cancelled", "UNPAID": "unpaid", "ON_HOLD": "hold",
               "RETURNED": "returned", "REFUNDED": "returned", "RETURN_COMPLETED": "returned",
               "REFUND_COMPLETED": "returned", "RETURN_OR_REFUND_COMPLETED": "returned"}


def _variant(item, mapping, resolver, qty):
    name = str(item.get("product_name") or "").strip()[:300]
    sku = str(item.get("sku_name") or "").strip()[:500]
    seller = str(item.get("seller_sku") or "").strip()[:100]
    pid = str(item.get("product_id") or "")
    code = mapping.get(pid) or order_code(name, seller)
    if code == UNKNOWN_CODE:
        code = ""
    key = code or pid or name or seller or str(item.get("sku_id") or UNKNOWN)
    # Keep the exact colour combination and sleeve style rather than folding into warehouse colours.
    color, size = classify_variation(code, sku, {})
    if color == UNKNOWN_COLOR:
        color = UNKNOWN
    style = re.search(r"\b(dài|dai|cộc|cộc|coc|ngắn|ngan)\s+tay\b", color, re.I)
    sleeve = ""
    if style:
        sleeve = "Dài tay" if norm(style[1]) == "DAI" else "Cộc tay"
        color = re.sub(r"\(\s*\)", "", color[:style.start()] + color[style.end():]).strip(" ,-/") or UNKNOWN
    info = bundle_qty_info(sku)
    resolved = resolver(code or name, sku, qty)
    structured = resolved.get("source") == "structure"
    if structured:
        shirts = resolved["shirts"] if resolved["status"] == "ok" else None
    else:
        shirts = None if not sku or info["suspicious"] or re.search(r"\b(SET|QUAN)\b", norm(sku)) else qty * info["qty"]
    combo = info["qty"] > 1 or bool(re.search(r"\b(COMBO|SET)\b", norm(sku))) or (shirts or 0) > qty
    image = item.get("sku_image") or item.get("product_image") or ""
    return {"key": key, "code": code, "name": name or code or UNKNOWN, "seller": seller,
            "image": image if isinstance(image, str) and image.startswith("https://") else "",
            "sku": sku or UNKNOWN, "color": color, "style": sleeve, "size": size if size != UNKNOWN_SIZE else "Khác",
            "qty": qty, "shirts": shirts, "combo": combo}


def placed_orders(shops, mapping, resolver):
    """Count orders once per shop, with separate unit and shirt counts. No buyer fields."""
    products, orders, previous = {}, [], Counter()
    excluded = Counter()
    for shop in shops:
        for order in shop["orders"]:
            day = datetime.fromtimestamp(int(order["create_time"]), VN_TZ).date().isoformat()
            prior = day < shop["start"]
            status = order.get("status")
            if status not in _PAID:
                if not prior:
                    excluded[_EXCLUSIONS.get(status, "unknown")] += 1
                continue
            seen, lines, removed = set(), [], set()
            for item in order.get("line_items") or []:
                uid = item.get("id")
                if uid:
                    if uid in seen:
                        continue
                    seen.add(uid)
                reasons = [item.get(k) for k in ("display_status", "package_status", "return_status", "refund_status", "status")]
                reason = next((_EXCLUSIONS[r] for r in reasons if r in _EXCLUSIONS), None)
                if reason:
                    removed.add(reason)
                    continue
                qty = whole_number(item.get("quantity", 1))
                returned = whole_number(item.get("return_quantity"), blank=0)
                if not qty or returned > qty:
                    raise ValueError("Số lượng đơn TikTok không hợp lệ.")
                if returned:
                    removed.add("returned")
                if qty > returned:
                    line = _variant(item, mapping, resolver, qty - returned)
                    if prior:
                        previous[line["key"]] += line["qty"]
                    else:
                        key = line["key"]
                        product = products.setdefault(key, {k: line[k] for k in ("key", "code", "name", "image")})
                        if not product["image"]:
                            product["image"] = line["image"]
                        lines.append({k: v for k, v in line.items() if k not in ("name", "image", "code")})
            if prior:
                continue
            if not lines:
                excluded["returned" if "returned" in removed else "cancelled" if "cancelled" in removed else "unknown"] += 1
                continue
            if removed:
                excluded["partial"] += 1
            region, province = _province(order)
            orders.append({"id": str(order["id"]), "shop": shop["id"], "day": day, "province": province,
                           "region": region, "status": status, "lines": lines})
    return {"products": [{**p, "previous": previous[k]} for k, p in products.items()],
            "orders": orders, "excluded": excluded}
