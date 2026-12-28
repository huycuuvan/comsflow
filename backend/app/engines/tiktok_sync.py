"""Two independent timelines. Never add a pending amount to a settled amount."""
from collections import Counter, defaultdict


def summary(days, shops, sales, receipts, detail=False):
    details = []
    daily = []
    statements = []
    paid = defaultdict(list)
    seen = {}
    bill_ids = set()
    for (shop, day), block in sorted(receipts.items()):
        for bill in block["bills"]:
            if (shop, bill["id"]) in bill_ids:
                raise ValueError("Mã sao kê xuất hiện nhiều ngày. Hãy kiểm tra kỳ đồng bộ.")
            bill_ids.add((shop, bill["id"]))
            for tx in bill["lines"]:
                key = (shop, tx["id"])
                if key in seen:
                    raise ValueError("Trùng mã giao dịch giữa các sao kê. Hãy đồng bộ lại các ngày liên quan.")
                seen[key] = tx["order"]
                if tx["type"] == "ORDER":
                    paid[shop, tx["order"]].append({**tx, "bill": bill["id"], "date": day, "at": block["at"]})
            if day in days:
                statements.append({"shop": shop, "date": day, **{k: v for k, v in bill.items() if k != "lines"}})

    updates = []
    missing = []
    orders = set()
    pending_ids = set()
    for day in days:
        counts = Counter()
        for shop in shops:
            block = sales.get((shop, day))
            receipt = receipts.get((shop, day))
            if block is None or receipt is None:
                missing.append({"shop": shop, "day": day})
                continue
            updates.extend([block["at"], receipt["at"]])
            pending = defaultdict(list)
            for tx in block["pending"]:
                key = (shop, tx["id"])
                if key in pending_ids:
                    raise ValueError("Giao dịch tạm tính trùng ngày. Hãy đồng bộ lại cả kỳ.")
                if key in seen and seen[key] != tx["order"]:
                    raise ValueError("Mã giao dịch được gắn với hai đơn khác nhau.")
                pending_ids.add(key)
                pending[tx["order"]].append(tx)
            for order in block["orders"]:
                key = (shop, order["id"])
                if key in orders:
                    raise ValueError("Đơn trùng giữa các ngày. Hãy đồng bộ lại cả kỳ.")
                orders.add(key)
                counts["orders"] += 1
                status = order["status"]
                counts["cancelled"] += status == "CANCELLED"
                estimates = pending.pop(order["id"], [])
                actual = paid.get(key, [])
                excluded = status in ("UNPAID", "ON_HOLD", "CANCELLED")
                if detail:
                    matched = actual or ([] if excluded else estimates)
                    details.append({"shop": shop, "id": order["id"], "status": status,
                                    "state": "settled" if actual else "excluded" if excluded else "pending" if estimates else "missing",
                                    "revenue": sum(t["revenue"] for t in matched) if matched else None,
                                    "net": sum(t["net"] for t in matched) if matched else None,
                                    "bills": sorted({t["date"] + " · " + t["bill"] for t in actual})})
                if actual:
                    updates.extend(t["at"] for t in actual)
                    counts["settledOrders"] += 1
                    counts["orderRevenue"] += sum(t["revenue"] for t in actual)
                    counts["orderSettlement"] += sum(t["net"] for t in actual)
                    counts["replaced"] += bool(estimates)
                elif excluded:
                    counts["review"] += len(estimates)
                    counts["excluded"] += 1
                elif estimates:
                    counts["pendingOrders"] += 1
                    counts["estimate"] += sum(t["net"] for t in estimates)
                    counts["estRevenue"] += sum(t["revenue"] for t in estimates)
                else:
                    counts["unmatched"] += 1
            counts["review"] += sum(map(len, pending.values())) + block["review"]
            for bill in receipt["bills"]:
                counts["statementCount"] += 1
                counts["source"] += bill["source"]
                counts["net"] += bill["net"]
                counts["revenue"] += bill["revenue"]
                counts["review"] += bill["review"]
        daily.append({"day": day, **{k: counts[k] for k in FIELDS}})
    # Partial shop totals must never look like results for the entire period.
    totals = {k: sum(d[k] for d in daily) for k in FIELDS}
    if any(abs(d[k]) >= 2**53 for d in [*daily, totals] for k in FIELDS):
        raise ValueError("Số tiền vượt giới hạn hiển thị chính xác. Hãy chọn kỳ ngắn hơn.")
    return {"details": details if not missing else [], "shops": [{"id": sid, "name": name} for sid, name in shops.items()],
            "missing": missing, "oldest": min(updates, default=None), "latest": max(updates, default=None),
            "daily": daily if not missing else [], "statements": statements if not missing else [],
            "total": None if missing or not shops else totals}


FIELDS = ("orders", "cancelled", "excluded", "settledOrders", "pendingOrders", "unmatched", "replaced",
          "orderRevenue", "orderSettlement", "estimate", "estRevenue", "statementCount", "source",
          "net", "revenue", "review")
