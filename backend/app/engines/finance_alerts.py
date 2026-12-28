"""User-defined Finance thresholds. Only evaluate a ratio when its own inputs exist."""
from .common import date_range
from .finance_planning import channel_values

MARKETS = ("tiktok", "shopee")
ALL = (*MARKETS, "retail")
# Key, label, default percentage, eligible channels
METRICS = {
    "ads": ("Quảng cáo / doanh thu thuần", 20, MARKETS),
    "cogs": ("Giá vốn / doanh thu thuần", 45, ALL),
    "fees": ("Phí sàn / doanh thu thuần", 25, MARKETS),
    "ops": ("Vận hành / doanh thu thuần", 15, ALL),
    "margin": ("Biên lợi nhuận ròng", 10, ALL),
    "refund": ("Tỷ lệ hoàn thực tế theo giá trị", 10, MARKETS),
}


def defaults():
    return {key: {"enabled": True, "threshold": threshold, "channels": list(channels),
                  "severity": "danger" if key == "margin" else "warning"}
            for key, (_, threshold, channels) in METRICS.items()}


def _values(c, report, alloc, days):
    ch = c["channel"]
    applicable = [k for k, (_, _, channels) in METRICS.items() if ch in channels]
    if not days or not report["daily"]:
        return {k: (None, "Chưa có dữ liệu bán hàng trong kỳ") for k in applicable}
    if ch in MARKETS and days - {row["date"] for row in report["daily"]}:
        return {k: (None, "Chưa đủ ngày có số liệu bán hàng") for k in applicable}
    if ch == "shopee" and any(o["returnFlagUnquantified"] for o in report["orders"]):
        return {k: (None, "Có đơn hoàn chưa rõ số lượng") for k in applicable}

    values = channel_values(c, report, alloc)
    net = values["net"]
    pending = any(row.get("channel") in (ch, None, "all") for row in alloc["unmatched"])
    ads_missing = values["adTotal"] is None
    if ch == "tiktok":
        ads = report["ads"]
        ads_missing = ads_missing or (ads["source"] != "manual" and not days.issubset(ads["covered_days"]))
    costs_missing = values["cogs"] is None
    amounts = {"ads": values["adTotal"], "fees": values["platform"], "cogs": values["cogs"],
               "ops": values["fixed"] + values["variable"], "margin": values["profit"]}
    result = {}
    for key in applicable:
        if key == "refund":
            if ch == "tiktok":
                diagnostic = report["diagnostics"]
                base, returned = diagnostic.get("grossSeller", 0), diagnostic.get("actualRefund", 0)
            else:
                base, returned = report["total"]["gross"], report["total"]["returnedRevenue"]
            result[key] = (100 * returned / base, "") if base > 0 else (None, "Chưa có giá trị hàng trước hoàn")
        elif net <= 0:
            result[key] = (None, "Doanh thu thuần chưa dương")
        elif key in ("ads", "margin") and ads_missing:
            result[key] = (None, "Chưa đủ dữ liệu quảng cáo")
        elif key in ("cogs", "margin") and costs_missing:
            result[key] = (None, "Còn giá vốn hoặc combo cần kiểm tra")
        elif key in ("ops", "margin") and pending:
            result[key] = (None, "Còn chi phí chưa phân bổ")
        else:
            result[key] = (100 * amounts[key] / net, "")
    return result


def evaluate(overview, rules, today):
    days = set(date_range(overview["from"], min(today.isoformat(), overview["to"])))
    results = []
    for c in overview["channels"]:
        ch = c["channel"]
        values = _values(c, overview["reports"][ch], overview["expense_allocation"], days)
        for key, (value, reason) in values.items():
            rule = rules[key]
            active = rule["enabled"] and ch in rule["channels"]
            threshold = rule["threshold"]
            ratio = round(value, 8) if value is not None else None
            triggered = active and ratio is not None and (ratio < threshold if key == "margin" else ratio > threshold)
            results.append(dict(metric=key, channel=ch, value=ratio, reason=reason, triggered=triggered))
    return results


def alerts(overview, rules, today):
    out = []
    for result in evaluate(overview, rules, today):
        if not result["triggered"]:
            continue
        key = result["metric"]
        rule = rules[key]
        direction = "dưới" if key == "margin" else "vượt"
        actual = f'{result["value"]:.4f}'.rstrip("0").rstrip(".").replace(".", ",")
        limit = str(rule["threshold"]).replace(".", ",")
        out.append({"channel": result["channel"], "severity": rule["severity"], "code": "threshold-" + key,
                    "message": f"{METRICS[key][0]} đạt {actual}%, {direction} ngưỡng {limit}%."})
    return out
