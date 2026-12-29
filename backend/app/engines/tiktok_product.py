"""Product contribution after configured deductions, using the same net bases as the channel."""
from collections import defaultdict
from math import floor


def _allocate(total, weights):
    """Allocate whole VND by largest remainder, preserving the rounded pool."""
    amount = round(total)
    base = sum(weights)
    if not base:
        return [0] * len(weights)
    raw = [amount * v / base for v in weights]
    values = [floor(v) for v in raw]
    for i in sorted(range(len(raw)), key=lambda i: values[i] - raw[i])[:amount - sum(values)]:
        values[i] += 1
    return values


def analyze(details, report, allocation):
    days = {d["date"]: d for d in report["daily"]}
    rate = 1 - report["assumptions"]["returnRate"]
    groups = defaultdict(list)
    order_codes = defaultdict(set)
    orders_by_day = defaultdict(set)
    seen = set()
    for line in sorted(details, key=lambda row: row["date"]):
        day = days.get(line["date"])
        if not day or day["source"] == "manual" or not line["isActive"]:
            continue
        code = line["family"]
        if not code or code == "UNKNOWN":
            code = "Chưa xác định"
        # ``sold`` is False on a line that only carries the fees of a cancelled or refunded order.
        sold = line.get("sold", True)
        groups[code].append({"date": line["date"], "sku": line["sku"] or line["product"], "order": line["order"],
                             "qty": line["lineQty"] if sold else 0, "revenue": line["gmv"] * rate,
                             "settle": line["settle"] * rate, "cogs": line["cogs"] * rate,
                             **({} if sold else {"sold": False})})
        if line["order"] and sold:
            order_codes[line["order"]].add(code)
            if line["order"] not in seen:
                orders_by_day[line["date"]].add(line["order"])
                seen.add(line["order"])

    manual_orders = 0
    manual = "Nhập tay · chưa tách mã"
    for d in days.values():
        if d["source"] == "manual":
            manual_orders += d["orderCount"]
            groups[manual].append({"date": d["date"], "sku": "", "order": "", "qty": None, "revenue": d["gmvAfter"],
                                   "settle": d["settleAfter"], "cogs": d["cogsAfter"]})

    codes = sorted(groups)
    weights = [sum(row["revenue"] for row in groups[code]) for code in codes]
    auto_weights = [v if code != manual else 0 for v, code in zip(weights, codes)]
    total = report["total"]
    manual_ads = sum(d["adsActual"] for d in days.values() if d["source"] == "manual")
    ads = _allocate(round(total["adsActual"]) - round(manual_ads), auto_weights)
    if manual in groups:
        ads[codes.index(manual)] = round(manual_ads)
    extra = allocation["by_channel"]["tiktok"]
    taxes = _allocate(total.get("taxDeduction", 0), weights)
    operations = _allocate(total["ops"] + extra, weights)
    pending = any(u.get("channel") in (None, "all", "tiktok") for u in allocation["unmatched"])
    quality = report["quality"]
    missing_ads = quality["ads_missing"]
    missing_cost = bool(quality["cost_warnings"])
    ready = not (missing_ads or missing_cost or pending)
    if sum(ads) != round(total["adsActual"]) or sum(operations) != round(total["ops"] + extra):
        pending = True
        ready = False

    products = []
    for i, code in enumerate(codes):
        lines = groups[code]
        ids = {r["order"] for r in lines if r["order"] and r.get("sold", True)}
        count = manual_orders if code == manual else len(ids)
        share = count if code == manual else sum(1 / len(order_codes[oid]) for oid in ids)
        revenue = weights[i]
        settle = sum(r["settle"] for r in lines)
        cogs = sum(r["cogs"] for r in lines)
        profit = settle - cogs - ads[i] - operations[i] - taxes[i] if ready else None
        products.append({"code": code, "manual": code == manual, "revenue": revenue, "fees": revenue - settle,
                         "orders": count, "orderShare": share, "qty": None if code == manual else sum(r["qty"] for r in lines),
                         "cogs": None if missing_cost else cogs, "ads": None if missing_ads else ads[i],
                         "ops": None if pending else operations[i], "profit": profit, "tax": taxes[i], "lines": lines})

    # Period charges are apportioned across dates for the trend, not deducted a second time.
    daily = list(days.values())
    day_extra = _allocate(extra, [d["gmvAfter"] for d in daily])
    trend = [{"date": d["date"], "revenue": d["gmvAfter"], "orders": d["orderCount"] if d["source"] == "manual" else len(orders_by_day[d["date"]]),
              "profit": d.get("profitAfter", d["settleAfter"] - d["cogsAfter"] - d["adsActual"] - d["ops"]) - day_extra[i] if ready else None}
             for i, d in enumerate(daily)]
    return {"products": products, "trend": trend, "orders": len(order_codes) + manual_orders,
            "ready": ready, "pending": pending, "expenses": [x for x in allocation["lines"] if x["channel"] == "tiktok"]}
