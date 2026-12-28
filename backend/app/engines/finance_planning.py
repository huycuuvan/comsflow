"""Monthly planning. Money is VND, percentage inputs are basis points of GMV."""
from calendar import monthrange
from datetime import date

FEE_PARTS = ("commission", "transaction", "shipping", "affiliate", "service", "other")
INPUTS = (*FEE_PARTS, "refund", "ads", "adsTax", "adjustment", "cogs", "fixed", "variable", "tax", "profit")


def project(body: dict) -> dict:
    gmv = body["gmv"]
    values = {k: ((v * gmv + 5000) // 10000 if k in body["rates"] else v) for k, v in body["values"].items()}
    values["gmv"] = gmv
    values["platform"] = sum(values[k] for k in FEE_PARTS)
    values["net"] = gmv - values["refund"]
    values["adTotal"] = values["ads"] + values["adsTax"]
    values["remaining"] = values["net"] - values["platform"] - values["adTotal"] + values["adjustment"]
    values["expected"] = values["remaining"] - values["cogs"] - values["fixed"] - values["variable"] - values["tax"]
    return values


def month_bounds(month: str, today: date) -> tuple[date, date, int]:
    start = date.fromisoformat(month + "-01")
    end = start.replace(day=monthrange(start.year, start.month)[1])
    elapsed = max(0, min(end.day, (today - start).days + 1))
    return start, end, elapsed


def channel_values(c: dict, report: dict, allocation: dict) -> dict:
    ch = c["channel"]
    t = report.get("total", {})
    quality = report["quality"]
    lines = [x for x in allocation["lines"] if x["channel"] == ch]
    fixed = sum(x["amount"] for x in lines if x["kind"] == "fixed")
    variable = c["additional_expense"] - fixed
    pending = any(x.get("channel") in (None, "all", ch) for x in allocation["unmatched"])
    refund = platform = ads = vat = tax = 0
    if ch == "tiktok":
        refund = c["gmv"] - t["gmvAfter"]
        platform = t["gmvAfter"] - t["settleAfter"]
        ads, vat, tax = t["adsRaw"], t["adsTax"], t["taxDeduction"]
        variable += t["ops"]
    elif ch == "shopee":
        refund, platform = t["returnReserve"], t["fees"]
        ads, vat = t["adsBeforeTax"], t["adsVat"]
        variable += t["agency"]
    else:
        variable += c["other_direct"]
    no_ads = quality.get("ads_missing") or not quality.get("adsComplete", True)
    no_cost = quality.get("cost_warnings") or quality.get("missingCostLines") or quality.get("suspiciousBundle")
    net = c["gmv"] - refund
    return {
        "gmv": c["gmv"], "net": net, "refund": refund, "platform": platform,
        "ads": None if no_ads else ads, "adsTax": None if no_ads else vat,
        "adTotal": None if no_ads else c["ads"], "remaining": None if no_ads else net - platform - c["ads"],
        "cogs": None if no_cost else c["cogs"], "fixed": fixed, "variable": variable, "tax": tax,
        "profit": None if no_ads or no_cost or pending else c["profit"],
    }


def actuals(overview: dict, scope: str) -> dict:
    parts, warnings, days = [], [], {}
    allocation = overview["expense_allocation"]
    coverage = {}
    for c in overview["channels"]:
        ch = c["channel"]
        if scope not in ("all", ch):
            continue
        report = overview["reports"][ch]
        coverage[ch] = len(report["daily"])
        if not report["daily"] and not c["additional_expense"]:
            continue
        parts.append(channel_values(c, report, allocation))
        warnings.extend(c["warnings"])
        for d in report["daily"]:
            days[d["date"]] = days.get(d["date"], 0) + d.get("gmv", d.get("revenue", 0))
    warnings.extend(u["name"] + " · " + (u.get("reason") or "Chưa phân bổ")
                    for u in allocation["unmatched"] if scope == "all" or u.get("channel") in (scope, "all", None))
    totals = {}
    if parts and days:
        for key in parts[0]:
            values = [part[key] for part in parts]
            totals[key] = None if None in values else round(sum(values))
    return {"actual": totals, "daily": {k: round(v) for k, v in days.items()},
            "warnings": list(dict.fromkeys(warnings)), "coverage": coverage}
