"""Shopee Order.all drilldowns. The existing estimator owns all accounting totals."""
import re
from collections import Counter, defaultdict
from datetime import date

from . import shopee as sp
from .common import norm, parse_num, to_iso_date
from .production_sales import classify_variation
from .tiktok_product import _allocate
from .variant_cost import bundle_qty

FEES = {"fixedFee": "Phí cố định", "service": "Phí Dịch Vụ", "transaction": "Phí xử lý giao dịch",
        "shipping": "Phí vận chuyển trả hàng (đơn Trả hàng/hoàn tiền)"}
METRICS = {"views": "Số lượt xem", "clicks": "Số lượt click", "cart": "Thêm vào giỏ hàng",
           "conversions": "Lượt chuyển đổi", "sold": "Sản phẩm đã bán", "sales": "Doanh số",
           "direct": "Doanh số trực tiếp", "spend": "Chi phí"}


def detect(book):
    for sheet in book:
        rows = sheet["rows"]
        for i, row in enumerate(rows[:30]):
            headers = {norm(x) for x in row}
            if {"MA DON HANG", "NGAY DAT HANG", "TRANG THAI DON HANG", "SO LUONG",
                "TONG SO TIEN NGUOI MUA THANH TOAN", "TEN SAN PHAM"} <= headers:
                return "shopee_orders", [sheet], None, None
            if {"TEN DICH VU HIEN THI", "CHI PHI", "DOANH SO"} <= headers:
                for meta in rows[:i]:
                    if meta and norm(meta[0]) == "KHOANG THOI GIAN":
                        dates = re.findall(r"\d{1,2}/\d{1,2}/\d{4}", " ".join(map(str, meta)))
                        if len(dates) == 2:
                            a, b = map(to_iso_date, dates)
                            if a and b and a <= b:
                                return "shopee_ads", [{**sheet, "rows": rows[i:]}], a, b
                raise ValueError("Không đọc được khoảng thời gian. Hãy xuất lại CSV Dịch vụ Hiển thị từ Shopee.")
    raise ValueError("Hãy chọn file Order.all hoặc Dịch vụ Hiển thị nguyên bản của Shopee.")


def state(f):
    status = str(sp.value(f, "Trạng Thái Đơn Hàng"))
    ret = str(sp.value(f, "Trạng thái Trả hàng/Hoàn tiền"))
    if norm(ret) in ("-", "/", "0", "N/A", "NONE", "NO RETURN") or norm(ret).startswith(("KHONG", "CHUA")):
        ret = ""
    if not ret and re.search(r"TRA HANG|HOAN TIEN|REFUND|RETURN", norm(status)):
        ret = status
    qty = max(0, sp.money(f, "Số lượng"))
    back = min(qty, max(0, sp.money(f, "Số lượng sản phẩm được hoàn trả")))
    return status, bool(re.search(r"DA HUY|CANCEL", norm(status))), ret, qty, back


def preview(kind, facts):
    if kind == "shopee_ads":
        return {"spend": round(sum(max(0, sp.money(r["payload"]["fields"], "Chi phí")) for r in facts))}
    orders, canceled, returned, flagged = set(), set(), set(), set()
    revenue, fees = Counter(), defaultdict(Counter)
    for r in facts:
        f = r["payload"]
        key = str(sp.value(f, "Mã đơn hàng")).strip()
        _, cancel, ret, qty, back = state(f)
        if qty:
            revenue[key] += sp.revenue_line(f) * (qty - back) / qty
        for field, label in FEES.items():
            fees[key][field] = max(fees[key][field], abs(sp.money(f, label)))
        orders.add(key)
        if cancel:
            canceled.add(key)
        if back:
            returned.add(key)
        if ret:
            flagged.add(key)
    return {"orders": len(orders), "canceled": len(canceled), "returned": len(returned - canceled),
            "gross": round(sum(revenue[k] for k in orders - canceled)),
            "fees": round(sum(sum(fees[k].values()) for k in orders - canceled)),
            "review": len(flagged - returned - canceled)}


def campaigns(rows, start, end, sold):
    result = []
    for row in rows:
        if not (row.get("periodVerified") and start <= row["periodStart"] <= row["periodEnd"] <= end):
            continue
        f = row["fields"]
        info = sp.campaign_code(row)
        metrics = {}
        for k, title in METRICS.items():
            v = sp.value(f, title)
            metrics[k] = None if str(v).strip() in ("", "-", "/") else round(parse_num(v))
        result.append({**metrics, "name": info["name"], "code": info["code"] if sold[info["code"]] else "",
                       "from": row["periodStart"], "to": row["periodEnd"], "spend": max(0, metrics["spend"] or 0)})
    return sorted(result, key=lambda x: -x["spend"])


def product(f):
    name = str(sp.value(f, "Tên sản phẩm"))
    sku = str(sp.value(f, "SKU phân loại hàng", "SKU phân loại"))
    return sp.code_from(name, sku), name, sku


def history(rows):
    past = Counter()
    for row in rows:
        f = row.get("fields", row)
        _, canceled, _, qty, back = state(f)
        if not canceled:
            past[product(f)[0]] += qty - back
    return past


def split(items, key, total, weights):
    for item, amount in zip(items, _allocate(total, weights)):
        item[key] = amount


def analyze(report, rows, ad_rows, allocation, resolver, settings, previous=None):
    t, q = report["total"], report["quality"]
    start, end = report["from"], report["to"]
    valid = {o["order"]: o for o in report["orders"]}
    groups = {}
    sold = Counter()
    cost_recovery = min(1, max(0, float(settings["returnCostRecovery"]) / 100))
    reserve = min(1, max(0, float(settings["returnRate"]) / 100))
    for row in rows:
        f = row.get("fields", row)
        key = str(row.get("order") or sp.value(f, "Mã đơn hàng", "Order ID")).strip()
        raw_date = str(sp.value(f, "Ngày đặt hàng", "Ngày tạo đơn"))
        day = row.get("date") or to_iso_date(raw_date)
        if not key or not day or not start <= day <= end:
            continue
        status, _, ret, qty, back = state(f)
        if key not in groups:
            hour = re.search(r"[ T](\d{1,2}):", raw_date)
            province = re.sub(r"^(Tỉnh|Thành phố|TP\.?)\s+", "", str(sp.value(f, "Tỉnh/Thành phố")), flags=re.I)
            groups[key] = dict(order=key, date=day, hour=int(hour[1]) if hour else None, status=status,
                               canceled=key not in valid, province=province or "Chưa rõ", returns="", lines=[],
                               **dict.fromkeys(FEES, 0))
        o = groups[key]
        if ret:
            o["returns"] = ret
        code, title, sku = product(f)
        variation = str(sp.value(f, "Tên phân loại hàng", "Tên phân loại"))
        color, size = classify_variation(code, re.sub(r"\s*\([^)]*\)$", "", variation))
        r = resolver(f"{title} {code}", f"{variation} {sku}", 1)
        mult = max(1, int(r.get("bundle_qty") or bundle_qty(variation) or 1))
        unit = max(0, float(r.get("unit_cost") or 0)) * (1 if r.get("source") == "structure" else mult)
        gross = sp.revenue_line(f)
        revenue = gross * (qty - back) / qty if qty and not o["canceled"] else 0
        if not o["canceled"]:
            sold[code] += revenue
            for k, label in FEES.items():
                o[k] = max(o[k], round(abs(sp.money(f, label))))
        o["lines"].append(dict(code=code, color=color, size=size, variant=variation, qty=qty, back=back,
                               combo=mult > 1 or bool(re.search(r"\bSET\b|COMBO|PACK|BO\s+\d", norm(title))),
                               weight=revenue, gross=round(gross), rawCost=unit * qty,
                               costWeight=unit * (qty - cost_recovery * (back + reserve * (qty - back)))))
    ads = campaigns(ad_rows, start, end, sold)
    pools = Counter()
    for c in ads:
        pools[c["code"]] += c["spend"]
    active = [groups[key] for key in valid]
    days = {o["date"] for o in groups.values()}
    span = (date.fromisoformat(end) - date.fromisoformat(start)).days + 1
    partial = len(days) < span
    pending = any(x.get("channel") in ("shopee", "all", None) for x in allocation["unmatched"])
    ops = round(allocation["by_channel"].get("shopee", 0))
    fixed = round(sum(x["amount"] for x in allocation["lines"] if x["channel"] == "shopee" and x["kind"] == "fixed"))
    total = {k: round(v) for k, v in t.items()}
    total.pop("profitAfter", None)
    total.update(fixed=fixed, variable=ops - fixed, ops=ops, rawCost=round(sum(
        line["rawCost"] for o in active for line in o["lines"])), days=len(days), span=span)
    for k in FEES:
        total[k] = sum(o[k] for o in active)
    total["net"] = total["gmv"] - total["returnReserve"]
    total["remaining"] = total["net"] - total["fees"] - total["adsActual"]
    total["profit"] = total["remaining"] - total["cogs"] - total["agency"] - ops
    for key, source in (("net", "gmv"), ("cogs", "cogs"), ("agency", "agency"), ("ads", "ads"), ("ops", "gmv")):
        split(active, key, total["adsActual" if key == "ads" else key], [valid[o["order"]][source] for o in active])
    products = defaultdict(Counter)
    daily = defaultdict(Counter)
    for o in groups.values():
        v = valid.get(o["order"])
        lines = o["lines"]
        o["qty"] = sum(x["qty"] for x in lines)
        o["back"] = sum(x["back"] for x in lines)
        o["review"] = bool(v and o["returns"] and not o["back"])
        o["missing"] = bool(v and v["missingCost"])
        o["gross"] = sum(x["gross"] for x in lines)
        o["fees"] = round(v["fees"]) if v else 0
        o["refund"] = round(v["returnedRevenue"]) if v else 0
        d = daily[o["date"]]
        d["canceled"] += int(not v)
        if not v:
            continue
        weights = [x["weight"] for x in lines]
        base = weights if sum(weights) else [x["gross"] for x in lines]
        if not sum(base):
            base = [1] * len(lines)
        ad_weights = [w * (pools[x["code"]] / (sold[x["code"]] or 1) + pools[""] / (t["gmv"] or 1))
                      for w, x in zip(weights, lines)]
        for k in ("net", "fees", "agency", "ops"):
            split(lines, k, o[k], base)
        split(lines, "cogs", o["cogs"], [x["costWeight"] for x in lines])
        split(lines, "ads", o["ads"], ad_weights)
        o["profit"] = o["net"] - sum(o[k] for k in ("fees", "agency", "ops", "cogs", "ads"))
        d["orders"] += 1
        for key in ("net", "fees", "ads", "cogs", "agency", "ops", "profit"):
            d[key] += o[key]
        for code in {x["code"] for x in lines}:
            products[code]["orders"] += 1
        for line in lines:
            bucket = products[line["code"]]
            bucket["qty"] += line["qty"] - line["back"]
            for k in ("net", "fees", "ads", "cogs", "agency", "ops"):
                bucket[k] += line[k]
            bucket["profit"] += line["net"] - sum(line[k] for k in ("fees", "agency", "ops", "cogs", "ads"))
    total["review"] = sum(o["review"] for o in active)
    warnings = [w for w in report["warnings"] if "yêu cầu hoàn" not in w]
    if total["review"]:
        warnings.append("Có đơn hoàn tiền chưa rõ số lượng. Cần đối chiếu trước khi trừ doanh thu.")
    if partial:
        warnings.append(f"Có đơn trong {len(days)}/{span} ngày. Kiểm tra kỳ nhập trước khi so sánh.")
    if pending:
        warnings.append("Còn chi phí vận hành chưa phân bổ.")
    unallocated = not t["gmv"] and (ops or total["adsActual"])
    if unallocated:
        warnings.append("Không có doanh thu để phân bổ. Chi phí chung chỉ hiển thị ở tổng kỳ.")
    no_cost = bool(q["missingCostLines"] or q["suspiciousBundle"])
    ready = q["ready"] and not (pending or partial or total["review"])
    if previous is not None and not partial:
        for code in previous:
            products.setdefault(code, Counter())
    else:
        previous = None

    def visible(record, *, summary=False):
        result = dict(record)
        if not ready or (unallocated and not summary):
            result["profit"] = None
        if no_cost:
            result["cogs"] = None
        if not q["adsComplete"]:
            result["ads"] = None
        return result

    if no_cost:
        total["rawCost"] = None
    if not q["adsComplete"]:
        for k in ("adsBeforeTax", "adsActual", "adsVat", "remaining"):
            total[k] = None
    for o in groups.values():
        for line in o["lines"]:
            for k in ("weight", "rawCost", "costWeight", "agency", "ops", "ads", "cogs", "fees"):
                line.pop(k, None)
    fields = ("net", "fees", "ads", "cogs", "agency", "ops", "profit", "orders", "qty", "canceled")

    def amounts(row):
        return visible({k: row[k] for k in fields})

    return {"total": visible(total, summary=True), "warnings": warnings, "periods": q["adsPeriods"], "combos": q["suspiciousBundle"],
            "orders": [visible(o) for o in sorted(groups.values(), key=lambda x: x["date"], reverse=True)],
            "daily": [dict(date=day, **amounts(daily[day])) for day in sorted(daily)],
            "products": [dict(code=code, previous=previous[code] if previous is not None else None, **amounts(p))
                         for code, p in sorted(products.items(), key=lambda pair: -pair[1]["net"])],
            "campaigns": ads}
