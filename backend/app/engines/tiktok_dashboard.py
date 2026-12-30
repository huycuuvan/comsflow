"""Map TikToday snapshots to the existing quick report by order creation day."""
from collections import defaultdict
from functools import lru_cache

from . import tiktok_product
from .production_sales import UNKNOWN_CODE, order_code


REVIEW_ISSUE = "Có khoản chờ đối chiếu. Xem chi tiết tại Đối soát sao kê."
ADJUSTMENT_ISSUE = "Có điều chỉnh chưa ghép được với đơn trong kỳ. Xem riêng theo ngày sao kê."
REFUND_ISSUE = "Đơn có hoàn tiền cần đối chiếu phần giá vốn thu hồi."


def unmatched_issue(count):
    return f"{count} đơn chưa có số tiền đối ứng nên chưa được tính vào báo cáo. Xem ở Đối soát sao kê."


def _line_costs(items, revenue, resolver, mapping):
    if not items:
        return None
    weights = [i["qty"] * (i["price"] or 0) for i in items]
    # Never invent a SKU split from a payment covering several different items.
    if len(items) > 1 and (sum(weights) != revenue or min(weights) <= 0):
        return None
    lines = []
    for item in items:
        code = mapping.get(item["pid"]) or order_code(item["product"], item["code"])
        product = item["product"] if code == UNKNOWN_CODE else code
        resolved = resolver(product, item["sku"], item["qty"])
        lines.append(({**item, "lookup": product}, resolved))
    return lines, weights if len(items) > 1 else [1]


def _ledger(tx, oid, day, factor):
    fees = tx.get("fees", {})
    shipping = tx.get("shipping", 0)
    adj = tx.get("adjustment", 0)
    delta = tx["net"] - tx.get("embeddedAds", 0) - tx["revenue"] - sum(fees.values()) - shipping - adj
    if delta:
        fees = {**fees, "Phí và thuế chưa tách": fees.get("Phí và thuế chưa tách", 0) + delta}
    parts = tx.get("shippingParts", {})
    review = bool(adj or delta or "fees" not in tx or sum(parts.values()) != shipping or
                  any("chưa xác định" in key or "chưa tách" in key for key in [*fees, *parts]))
    return {"order_id": oid, "date": day, "revenue": round(tx["revenue"] * factor),
            "shipping": round(shipping * factor), "shippingParts": {k: round(v * factor) for k, v in parts.items()},
            "fees": {k: round(v * factor) for k, v in fees.items()}, "adjustment": round(adj * factor),
            "adjustments": {"Điều chỉnh chưa tách": round(adj * factor)} if adj else {}, "needsReview": review}


def parse(summary, sales, receipts, resolver, assumptions, mapping, linked):
    """Apply expected returns only to unsettled orders. Settled money is already signed."""
    # A month holds tens of thousands of order lines and a few hundred distinct (product, variation, quantity).
    resolve = lru_cache(maxsize=None)(resolver)
    warnings, details, ledger = [], [], []
    meta = {"settled": 0, "estimated": 0, "reserve": 0, "pending": 0, "cancelled": 0, "returned": 0, "issues": [],
            "at": summary["latest"]}
    issues = meta["issues"]
    result = {"dates": [], "detail": details, "warnings": warnings, "audit": [], "api": meta, "ledger": ledger}
    if not linked or not summary["total"] or summary["missing"]:
        issues.append("Chưa đủ dữ liệu TikToday cho mọi shop và ngày. Kiểm tra liên kết và đồng bộ đủ kỳ.")
        return result
    # An order TikTok has given no amount for yet (usually placed minutes ago) is left out and said so; the rest of
    # the period is still shown. The warning keeps the report from counting as final, so no profit is presented.
    if count := summary["total"]["unmatched"]:
        issues.append(unmatched_issue(count))
    if summary["total"]["review"]:
        issues.append(REVIEW_ISSUE)

    days = {row["day"]: {"date": row["day"], "gmv": 0, "settle": 0, "cogs": 0, "orderCount": 0,
                         "taxFeeBase": 0, "shirts": 0} for row in summary["daily"]}
    lines, paid, estimates, adjustments = {}, defaultdict(list), defaultdict(list), defaultdict(list)
    for (shop, day), block in sales.items():
        for order in block["orders"]:
            lines[shop, order["id"]] = (day, order.get("items", []))
        for tx in block["pending"]:
            estimates[shop, tx["order"]].append(tx)
    for (shop, day), block in receipts.items():
        for bill in block["bills"]:
            for tx in bill["lines"]:
                key = shop, tx["order"]
                if tx["type"] == "ORDER":
                    paid[key].append(tx)
                elif tx["type"] != "GMV_PAYMENT_FOR_ADS":
                    if key in lines and tx.get("label") and tx["type"] != "OTHER_ADJUSTMENT":
                        adjustments[key].append(tx)
                    elif day in days:
                        issues.append(ADJUSTMENT_ISSUE)

    meta["cancelled"] = summary["total"]["cancelled"]
    for order in summary["details"]:
        if order["state"] in ("excluded", "missing"):
            continue
        key = order["shop"], order["id"]
        day, items = lines[key]
        d = days[day]
        oid = ":".join(key) if len(summary["shops"]) > 1 else order["id"]
        pending = order["state"] == "pending"
        factor = 1 - assumptions["returnRate"] if pending else 1
        raw = order["revenue"]
        revenue = round(raw * factor)
        meta["pending"] += int(pending)
        meta["estimated" if pending else "settled"] += raw
        meta["reserve"] += revenue - raw
        txs = estimates[key] if pending else paid[key]
        # Campaign ADS are deducted by the existing P&L engine, not a second time in settlement.
        amount = round((order["net"] - sum(t.get("embeddedAds", 0) for t in txs)) * factor)
        for tx in txs:
            entry = _ledger(tx, oid, day, factor)
            ledger.append(entry)
            base = sum(entry["fees"].get(k, 0) for k in ("Phí giao dịch", "Hoa hồng sàn", "Phí xử lý đơn hàng"))
            d["taxFeeBase"] += max(0, -base - entry["shipping"] - entry["adjustment"])
        for tx in adjustments[key]:
            amount += tx["net"]
            ledger.append({"order_id": oid, "date": day, "revenue": 0, "fees": {}, "shipping": 0,
                           "shippingParts": {}, "adjustment": tx["net"], "adjustments": {tx["label"]: tx["net"]},
                           "needsReview": False})
        d["gmv"] += revenue
        d["settle"] += amount
        # A cancelled or wholly refunded order is not a sale: its fees are still money, but it is not counted as an
        # order or as goods sold. A cancelled order also gave the goods no cost.
        cancelled = order["status"] == "CANCELLED"
        sold = not cancelled and raw > 0
        d["orderCount"] += sold
        meta["returned"] += not cancelled and raw <= 0
        split = _line_costs(items, raw, resolve, mapping)
        if not split:
            if not cancelled:
                warnings.append({"reason": f"Đơn {oid} thiếu phân loại hoặc chưa khớp doanh thu từng mã. Cần đồng bộ lại."})
            split = ([({"qty": 0, "product": "", "sku": ""}, {})], [1])
        rows, weights = split
        if len(rows) > 1:
            meta["allocated"] = True
        for (item, resolved), value, net in zip(rows, tiktok_product._allocate(revenue, weights),
                                                 tiktok_product._allocate(amount, weights)):
            bundle = resolved.get("bundle") or {}
            if not cancelled and resolved and (resolved.get("unit_cost") is None or resolved.get("status") == "review" or
                                               (bundle.get("suspicious") and not bundle.get("matched"))):
                warnings.append({"reason": f"Đơn {oid} chưa xác nhận được giá vốn sản phẩm."})
            cost = 0 if cancelled else round((resolved.get("cogs") or 0) * factor)
            d["cogs"] += cost
            d["shirts"] += (resolved.get("shirts") or 0) if sold else 0
            # ``lookup`` and ``factor`` let the costing screen price the line again with another price list.
            details.append({"date": day, "order": oid, "family": resolved.get("family"), "product": item["product"],
                            "sku": item["sku"], "lineQty": item["qty"], "gmv": value, "settle": net,
                            "cogs": cost, "isActive": True, "lookup": item.get("lookup", item["product"]),
                            **({} if factor == 1 else {"factor": factor}), **({} if sold else {"sold": False}),
                            **({"cancelled": True} if cancelled else {})})
        if not cancelled and (raw <= 0 or any(t["revenue"] < 0 for t in txs)):
            issues.append(REFUND_ISSUE)
    meta["issues"] = list(dict.fromkeys(issues))
    result["dates"] = list(days.values())
    return result
