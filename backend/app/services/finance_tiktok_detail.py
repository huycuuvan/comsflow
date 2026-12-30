"""The order lines behind a figure of the TikTok quick report, read when a drawer opens."""
from . import finance, finance_tiktok_daily
from ..engines import tiktok_fees, tiktok_product


def _source(db, ws, start, end):
    """(parsed, uploaded rows or None, assumptions, the days kept per day or None when lines are worked out now)."""
    settings = finance.get_settings(db, ws)
    a = finance.tiktok_assumptions(settings)
    parsed, last, _, rows = finance.tiktok_source(db, ws, start, end, a, finance.build_resolver(db, ws), synced=True,
                                                  daily=True)
    days = None
    if rows is None and "fees" in parsed:
        days = [day["date"] for day in parsed["dates"]]
    return parsed, rows, a, days


def fee_lines(db, ws, start, end, group, name, **options):
    parsed, rows, a, days = _source(db, ws, start, end)
    if days is None:
        if rows is None:
            a = {**a, "returnRate": 0}
        day = tiktok_fees.day_lines(finance.fee_ledger(parsed, rows, a))
        sections = tiktok_fees.finalize([tiktok_fees.summarize(day)])
        lines = day["lines"][group].get(name, [])
    else:
        sections = tiktok_fees.finalize(parsed["fees"])
        lines = [line for _, found in finance_tiktok_daily.lines(db, ws, days, group, name) for line in found]
    charges = [*sections["regular"], *sections["affiliate"], *sections["shippingParts"], *sections["adjustmentParts"]]
    baseline = next((c["baseline"] for c in charges if (c["group"], c["name"]) == (group, name)), None)
    return tiktok_fees.page(lines, baseline, **options)


def product_lines(db, ws, start, end, code, *, search="", number=1, size=50):
    parsed, rows, a, days = _source(db, ws, start, end)
    if days is None:
        rate = 1 if rows is None else 1 - a["returnRate"]
        lines = tiktok_product.group(parsed["detail"], rate=rate)["codes"].get(code, {}).get("lines", [])
    else:
        keys = ("sku", "order", "qty", "revenue", "settle", "cogs", "sold")
        lines = [{**dict(zip(keys, line)), "date": day}
                 for day, found in finance_tiktok_daily.lines(db, ws, days, "product", code) for line in found]
    return summarize_product(lines, search=search, number=number, size=size)


def summarize_product(lines, *, search="", number=1, size=50):
    """Lines of one product (earliest day first) added up by day, by variation and by order; orders newest first."""
    def total(field):
        out = {}
        for line in lines:
            key = line[field] or "Chưa xác định"
            row = out.get(key)
            if row is None:
                row = out[key] = {"id": key, "date": line["date"], "qty": 0, "revenue": 0, "settle": 0, "cogs": 0}
            row["qty"] += line["qty"] or 0
            for column in ("revenue", "settle", "cogs"):
                row[column] += line[column]
        return list(out.values())

    orders = [row for row in reversed(total("order")) if search in row["id"].lower()]
    return {"daily": [{"date": row["id"], "revenue": row["revenue"]} for row in total("date")],
            "skus": sorted(total("sku"), key=lambda row: -row["revenue"]),
            "orders": {"total": len(orders), "page": number, "size": size, "rows": orders[(number - 1) * size:number * size]}}
