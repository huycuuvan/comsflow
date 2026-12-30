"""Fee, shipping and adjustment lines of a settlement ledger, grouped as the cost drawers show them.

The same grouping as ``feeSections`` of the screen (ProfitBridge.ts), which still serves single statements. Lines are
collected per order day, so a period is the days added up: an order has all its ledger rows on the day it was placed."""
from collections import Counter

AFFILIATE = ("Hoa hồng liên kết", "Hoa hồng quảng cáo liên kết", "Hoa hồng đối tác", "Hoa hồng quảng cáo đối tác",
             "Tạm giữ hoa hồng liên kết", "Hoàn tạm giữ hoa hồng liên kết", "Phí tiếp thị liên kết bên ngoài")
GROUPS = ("fee", "shipping", "adjust")


def unresolved(name):
    return "chưa tách" in name or "chưa xác định" in name


def day_lines(ledger) -> dict:
    """{group: {name: [[order, date, revenue, amount]]}} in the order first seen, plus freight and adjustment."""
    orders, found = {}, {group: {} for group in GROUPS}
    freight = adjustment = 0
    review = False
    for row in ledger:
        oid = row["order_id"]
        order = orders.get(oid) or {"order": oid, "date": row["date"], "revenue": 0}
        if oid:
            orders[oid] = order
        order["date"] = order["date"] or row["date"]
        order["revenue"] += row["revenue"]

        def add(group, name, value, order=order, row=row):
            if not value:
                return
            entries = found[group].setdefault(name, {})
            # Opposite unresolved lines stay apart even when they share an order.
            if unresolved(name):
                entries[len(entries), "line"] = [{**order, "revenue": row["revenue"]}, value]
            elif (entry := entries.get(id(order))) is not None:
                entry[1] += value
            else:
                entries[id(order)] = [order, value]

        for name, value in row["fees"].items():
            add("fee", name, value)
        parts = row["shippingParts"]
        for name, value in parts.items():
            add("shipping", name, value)
        add("shipping", "Vận chuyển chưa tách", row["shipping"] - sum(parts.values()))
        freight += row["shipping"]
        for name, value in row["adjustments"].items():
            add("adjust", name, value)
        add("adjust", "Điều chỉnh chưa tách", row["adjustment"] - sum(row["adjustments"].values()))
        adjustment += row["adjustment"]
        review = review or bool(row.get("needsReview"))
    return {"lines": {group: {name: [[o["order"], o["date"], o["revenue"], amount] for o, amount in entries.values()]
                              for name, entries in names.items()} for group, names in found.items()},
            "freight": freight, "adjustment": adjustment, "review": review, "rows": len(ledger)}


def summarize(day: dict) -> dict:
    """What a period needs from one day without its lines. ``rates`` counts the fee shares of the orders charged, from
    which the period's median is taken; prices repeat, so shares do too."""
    charges = []
    for group in GROUPS:
        for name, lines in day["lines"][group].items():
            amounts = [line[3] for line in lines]
            rates = Counter(-amount / revenue for order, _, revenue, amount in lines
                            if order and amount < 0 and revenue > 0) if group != "adjust" and not unresolved(name) else {}
            charges.append([group, name, sum(amounts), len(lines), sum(a for a in amounts if a > 0),
                            sum(a for a in amounts if a < 0), [list(pair) for pair in rates.items()]])
    return {"charges": charges, **{key: day[key] for key in ("freight", "adjustment", "review", "rows")}}


def finalize(days: list[dict]) -> dict:
    """The fee sections of a period from the summaries of its days, earliest first."""
    merged: dict = {}
    for day in days:
        for group, name, amount, count, plus, minus, rates in day["charges"]:
            charge = merged.setdefault((group, name), {"group": group, "name": name, "amount": 0, "count": 0, "plus": 0,
                                                       "minus": 0, "rates": []})
            charge["amount"] += amount
            charge["count"] += count
            charge["plus"] += plus
            charge["minus"] += minus
            charge["rates"] += (rate for rate, times in rates for _ in range(times))
    for charge in merged.values():
        rates = sorted(charge.pop("rates"))
        middle = len(rates) // 2
        charge["baseline"] = None if len(rates) < 5 else (rates[middle] + rates[len(rates) - middle - 1]) / 2
        charge["flagged"] = 0 if charge["baseline"] is None else sum(r >= 2 * charge["baseline"] for r in rates)

    def of(group):
        return [c for c in merged.values() if c["group"] == group]

    fees, shipping, adjust = of("fee"), of("shipping"), of("adjust")
    affiliate = [c for c in fees if c["name"] in AFFILIATE]
    return {"regular": [c for c in fees if c["name"] not in AFFILIATE], "affiliate": affiliate,
            "commission": sum(c["amount"] for c in affiliate), "feeTotal": sum(c["amount"] for c in fees),
            "shippingParts": shipping, "adjustmentParts": adjust,
            "review": [c for c in [*fees, *shipping, *adjust] if unresolved(c["name"])],
            "alerts": sorted((c for c in [*fees, *shipping] if c["flagged"]), key=lambda c: -c["flagged"]),
            **{key: sum(day[key] for day in days) for key in ("freight", "adjustment", "rows")},
            "needsReview": any(day["review"] for day in days)}


def page(lines: list, baseline, *, search: str = "", high_only: bool = False, number: int = 1, size: int = 50) -> dict:
    """One page of a charge's order lines, largest amounts first."""
    rows = []
    for order, day, revenue, amount in sorted(lines, key=lambda line: -abs(line[3])):
        high = bool(baseline is not None and order and revenue > 0 and -amount / revenue >= 2 * baseline)
        if search in order and (high or not high_only):
            rows.append({"order": order, "date": day, "revenue": revenue, "amount": amount, "high": high})
    return {"total": len(rows), "amount": sum(r["amount"] for r in rows), "page": number, "size": size,
            "rows": rows[(number - 1) * size:number * size]}
