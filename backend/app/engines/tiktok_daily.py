"""One order day of a TikTok report, worked out once and added up when a period is opened.

Every order belongs to the day it was placed, so the figures of a period are its days added up. What spans days (an
adjustment naming no order of the period, what a statement left to check) is asked of the database when reading."""
from . import tiktok_dashboard, tiktok_fees, tiktok_product

META = ("settled", "estimated", "reserve", "pending", "cancelled", "returned")
CODE = ("revenue", "settle", "cogs", "qty", "orders", "share")


def build(parsed: dict, total: dict) -> tuple[dict, list]:
    """(summary, [(kind, name, lines)]) from ``tiktok_dashboard.parse`` of a single day and that day's counts."""
    day = parsed["dates"][0]
    grouped = tiktok_product.group(parsed["detail"])
    fees = tiktok_fees.day_lines(parsed["ledger"])
    api = parsed["api"]
    summary = {"date": day, "warnings": [w["reason"] for w in parsed["warnings"][:50]],
               "warningCount": len(parsed["warnings"]), "meta": {key: api[key] for key in META},
               # The newest reading behind the day: its own, and the statement days that paid its orders.
               "at": api["at"], "allocated": bool(api.get("allocated")), "unmatched": total["unmatched"],
               "review": total["review"],
               "refund": tiktok_dashboard.REFUND_ISSUE in api["issues"],
               "codes": [[code, *(found[key] for key in CODE)] for code, found in grouped["codes"].items()],
               "dayOrders": grouped["day_orders"].get(day["date"], 0), "orders": grouped["orders"],
               "fees": tiktok_fees.summarize(fees)}
    lines = [("product", code, [[x["sku"], x["order"], x["qty"], x["revenue"], x["settle"], x["cogs"], x.get("sold", True)]
                                for x in found["lines"]]) for code, found in grouped["codes"].items()]
    lines += [(group, name, rows) for group in tiktok_fees.GROUPS for name, rows in fees["lines"][group].items()]
    return summary, lines


def assemble(days: list[dict], *, review: bool, adjustment: bool) -> dict:
    """The days of a period (earliest first) in the shape ``tiktok_dashboard.parse`` answers with, order lines aside.
    ``review`` and ``adjustment`` are what the statements of the period leave to check."""
    meta = {key: sum(day["meta"][key] for day in days) for key in META}
    issues = []
    if unmatched := sum(day["unmatched"] for day in days):
        issues.append(tiktok_dashboard.unmatched_issue(unmatched))
    if review or any(day["review"] for day in days):
        issues.append(tiktok_dashboard.REVIEW_ISSUE)
    if adjustment:
        issues.append(tiktok_dashboard.ADJUSTMENT_ISSUE)
    if any(day["refund"] for day in days):
        issues.append(tiktok_dashboard.REFUND_ISSUE)
    meta.update(issues=issues, at=max((day["at"] for day in days if day["at"]), default=None))
    if any(day["allocated"] for day in days):
        meta["allocated"] = True
    products = tiktok_product.merge(
        {"codes": {code: {**dict(zip(CODE, values)), "lines": []} for code, *values in day["codes"]},
         "day_orders": {day["date"]["date"]: day["dayOrders"]}, "orders": day["orders"]} for day in days)
    return {"dates": [day["date"] for day in days], "detail": None, "audit": [], "api": meta, "ledger": None,
            "warnings": [{"reason": reason} for day in days for reason in day["warnings"]][:50],
            "warning_count": sum(day["warningCount"] for day in days), "products": products,
            "fees": [day["fees"] for day in days]}
