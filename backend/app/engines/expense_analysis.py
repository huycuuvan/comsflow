"""Operating expense drill-downs. Use the same bases, VAT and allocation rules as live P&L."""
from collections import Counter, defaultdict

from . import expenses, finance_planning
from .common import date_range, norm
from .tiktok_product import _allocate


def breakdown(item, bases, days, share):
    """Calculate a preview or recover the dates behind a posted amount, without writing a draft."""
    result = []
    if item["kind"] == "fixed":
        method = item["allocation_basis"]
        fixed = expenses.allocate_fixed(item, days[0], days[-1], bases.get(method), share)
        for channel, pct in expenses.channel_shares(item, share).items():
            if not pct:
                continue
            missing = next((m for m in fixed["unmatched"] if m["channel"] == channel), None)
            result.append({"channel": channel, "amount": fixed["by_channel"][channel], "share": pct,
                           "reason": missing["reason"] if missing else "", "daily": fixed["by_day"][channel]})
        return result

    vat = (item["vat_rate"], item["vat_included"], item["deduct_vat"])
    for channel in expenses.variable_channels(item):
        if item["driver"] == "revenue":
            basis = bases["gmv"].get(channel, {})
            values = expenses.variable_revenue_fee(item["rate_percent"], basis, days, *vat)
            daily = {d["date"]: d["amount"] for d in values["rows"]}
            base = sum(d["base"] for d in values["rows"])
        else:
            basis = bases["orders"].get(channel, {})
            daily = {d: expenses.variable_order_fee(basis[d], item["unit_amount"], *vat)
                     for d in days if basis.get(d) is not None}
            base = sum(basis[d] for d in daily)
        reason = "" if len(daily) == len(days) else f"Có dữ liệu {len(daily)}/{len(days)} ngày"
        result.append({"channel": channel, "amount": sum(daily.values()), "base": round(base),
                       "reason": reason, "daily": daily})
    return result


def applies(item, start, end):
    if item["kind"] != "fixed":
        return True
    first = item["period_start"]
    last = first if item["allocation_basis"] == "once" else item["period_end"] or first
    return bool(first and first <= end and last >= start)


def duplicate_keys(items, share):
    groups = defaultdict(list)
    for item in items:
        if item["kind"] == "fixed":
            split = expenses.channel_shares(item, share)
            rule = (item["period_start"], item["period_end"] if item["allocation_basis"] != "once" else None,
                    item["amount"], tuple(sorted(split.items())))
        else:
            rule = (item["driver"], item.get("unit_amount"), item.get("rate_percent"),
                    tuple(sorted(expenses.variable_channels(item))))
        groups[(norm(item["name"]), item["kind"], rule)].append(item["id"])
    return {key for ids in groups.values() if len(ids) > 1 for key in ids}


def posted(overview):
    alloc = overview["expense_allocation"]
    lines = sorted(alloc["lines"], key=lambda r: (r["expense_id"], r["channel"]))
    # Reconcile fixed / variable first, then distribute remaining dong by channel and item.
    grouped = defaultdict(list)
    for row in lines:
        grouped[row["kind"] == "fixed", row["channel"]].append(row)
    weights = [[sum(x["amount"] for x in grouped[fixed, ch]) for ch in expenses.CHANNELS]
               for fixed in (True, False)]
    result = {}
    for fixed, amount, channel_weights in zip((True, False), _allocate(alloc["total"], [sum(w) for w in weights]), weights):
        for ch, subtotal in zip(expenses.CHANNELS, _allocate(amount, channel_weights)):
            entries = grouped[fixed, ch]
            for entry, value in zip(entries, _allocate(subtotal, [x["amount"] for x in entries])):
                result[entry["expense_id"], ch] = value
    return result


def preview(item, bases, start, end, share):
    parts = breakdown(item, bases, date_range(start, end), share)
    total = round(sum(p["amount"] for p in parts))
    amounts = _allocate(total, [p["amount"] for p in parts])
    return {"inPeriod": applies(item, start, end), "total": total,
            "lines": [{"channel": p["channel"], "amount": amount if p["daily"] else None, "reason": p["reason"]}
                      for p, amount in zip(parts, amounts)]}


def analyze(items, overview, previous, bases, share):
    start, end = overview["from"], overview["to"]
    days = date_range(start, end)
    current = posted(overview)
    past = posted(previous) if previous else {}
    duplicates = duplicate_keys(items, share)
    pending = defaultdict(set)
    if previous:
        for row in previous["expense_allocation"]["unmatched"]:
            pending[row["expense_id"]].add(row.get("channel", "all"))
        for item in items:
            if item["status"] == "approved" and item["kind"] == "variable" and item["driver"] == "order":
                for ch in expenses.variable_channels(item):
                    if len(previous["reports"][ch]["daily"]) < len(days):
                        pending[item["id"]].add(ch)
    tracked = []
    for item in items:
        key = item["id"]
        included = applies(item, start, end)
        parts = breakdown(item, bases, days, share) if included and item["status"] == "approved" else []
        lines = []
        for part in parts:
            ch = part["channel"]
            amount = current.get((key, ch), 0)
            values = part.pop("daily")
            daily = dict(zip(values, _allocate(amount, list(values.values()))))
            lines.append({**part, "amount": amount, "daily": daily,
                          "previous": None if ch in pending.get(key, ()) else past.get((key, ch), 0)})
        tracked.append({**item, "lines": lines, "duplicate": key in duplicates, "inPeriod": included,
                        "prior": None if key in pending or not previous else sum(past.get((key, ch), 0) for ch in expenses.CHANNELS)})
    series = []
    for day in days:
        row = {"date": day}
        for ch in expenses.CHANNELS:
            gmv = bases["gmv"].get(ch, {}).get(day)
            row[ch] = {"gmv": round(gmv) if gmv is not None else None, "orders": bases["orders"].get(ch, {}).get(day)}
        series.append(row)
    return {"items": tracked, "series": series, "total": round(overview["expense_allocation"]["total"]),
            "previous": {ch: sum(v for (_, c), v in past.items() if c == ch) for ch in expenses.CHANNELS},
            "previousFrom": previous["from"] if previous else None, "previousTo": previous["to"] if previous else None,
            "previousMissing": sorted(set().union(*pending.values()))}


def budgets(month, overview, plans, limits, items):
    """Keep channel plans and category limits separate. Direct costs belong only to plan actuals."""
    categories = {i["id"]: i["category"] for i in items}
    fixed, variable, direct, spent = Counter(), Counter(), Counter(), Counter()
    missing = set()
    if overview:
        alloc = overview["expense_allocation"]
        for line in alloc["lines"]:
            ch = line["channel"]
            target = fixed if line["kind"] == "fixed" else variable
            for scope in (ch, "all"):
                target[scope] += line["amount"]
                spent[scope, categories.get(line["expense_id"])] += line["amount"]
        for row in overview["channels"]:
            ch = row["channel"]
            direct[ch] = overview["reports"][ch]["total"]["ops"] if ch == "tiktok" else row["other_direct"]
            direct["all"] += direct[ch]
        for u in alloc["unmatched"]:
            missing.update(("all", u.get("channel")))
        count = len(date_range(month + "-01", overview["to"]))
        for item in items:
            if item["status"] == "approved" and item["kind"] == "variable" and item["driver"] == "order":
                for ch in expenses.variable_channels(item):
                    if len(overview["reports"][ch]["daily"]) < count:
                        missing.update(("all", ch))
    groups = []
    for p in plans:
        scope = p["channel"]
        targets = finance_planning.project(p["payload"])
        for key, label, actual in (("fixed", "Định phí", fixed[scope]),
                                   ("variable", "Biến phí", variable[scope] + direct[scope])):
            groups.append({"name": label, "scope": scope, "type": key, "budget": targets[key],
                           "spent": round(actual) if overview else None, "partial": scope in missing,
                           "direct": round(direct[scope]) if key == "variable" else 0})
    for limit in limits:
        scope, name = limit["channel"], limit["category"]
        groups.append({"name": name, "scope": scope, "type": "category", "budget": limit["amount"],
                       "spent": round(spent[scope, name]) if overview else None, "partial": scope in missing, "direct": 0})
    return {"month": month, "through": overview["to"] if overview else None, "groups": groups}
