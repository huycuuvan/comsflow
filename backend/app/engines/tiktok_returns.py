"""Read-only TikTok reverse flow. A case is not a sale, and a refund is not a stock loss."""
import re
from collections import Counter, defaultdict
from datetime import datetime

from . import returns_v25 as rules
from .common import norm
from .production_sales import UNKNOWN_CODE, UNKNOWN_COLOR, UNKNOWN_SIZE, VN_TZ, classify_variation, order_code, whole_number
from .tiktok_orders import _province

CANCELLED = {"CANCELLED", "CANCELED"}
FAILED = ("TU CHOI NHAN", "KHONG LIEN LAC DUOC", "KHONG LIEN HE DUOC", "KHONG THE LIEN LAC VOI",
          "KHONG THE LIEN HE VOI", "GIAO HANG THAT BAI", "GIAO GOI HANG THAT BAI", "THAT LAC",
          "GIAO HANG KHONG THANH CONG", "KHONG GIAO DUOC HANG", "SU CO VAN CHUYEN", "SU CO LOGISTICS",
          "BOM HANG", "BUYER REFUSED DELIVERY", "BUYER REFUSED TO ACCEPT THE PACKAGE", "DELIVERY FAILED",
          "FAILED DELIVERY", "UNABLE TO CONTACT BUYER", "LOST IN TRANSIT", "PACKAGE LOST",
          "BUYER UNREACHABLE", "RECIPIENT UNREACHABLE", "UNDELIVERABLE")


def _failed(reason):
    text = norm(reason).replace("_", " ")
    return any(fragment in text for fragment in FAILED)


def _buyer_refused(reason):
    text = norm(reason).replace("_", " ")
    return bool(re.search(
        r"\b(?:(?:KHACH(?: HANG)?|NGUOI MUA|NGUOI NHAN)(?: DA)? TU CHOI (?:NHAN|LAY HANG)"
        r"|(?:BUYER|RECIPIENT) (?:HAS )?REFUSED (?:DELIVERY|TO ACCEPT|THE PACKAGE))\b", text))


def _delivery_outcome(order, shipping):
    reason = order["reason"] if order else ""
    if order and order["collected"] and order["cancelled"]:
        # Pickup alone does not establish a failed delivery, especially on a seller recall.
        if re.search(r"\b(THU HOI|GOI LAI HANG|RECALL(?:ED)?|RETURN TO SENDER REQUESTED)\b", norm(reason).replace("_", " ")):
            return "verify"
        if order["actor"] == "BUYER":
            return "failed"
    if any(r["kind"] == "cancel" and r.get("request") for r in shipping):
        return "verify" if order and order["collected"] else "cancel"
    if _failed(reason) or _buyer_refused(reason) or any(
            (r["kind"] == "failed" and not r.get("verifyDelivery")) or _failed(r["reason"])
            or _buyer_refused(r["reason"]) for r in shipping):
        return "failed"
    if order and order["cancelled"] and not order["collected"] and (order["actor"] or reason):
        return "cancel"
    return "verify"


def _day(value):
    return datetime.fromtimestamp(int(value), VN_TZ).date().isoformat() if value else None


def code_for(name, seller):
    value = order_code(name, seller)
    return "" if value == UNKNOWN_CODE else value


def _line(item, mapping):
    seller, name = str(item.get("seller_sku") or ""), str(item.get("product_name") or "")
    code = mapping.get(str(item.get("product_id") or "")) or code_for(name, seller)
    image = item.get("sku_image")
    return {"code": code, "name": name[:300], "sku": str(item.get("sku_name") or "")[:350],
            "seller": seller[:100], "qty": whole_number(item.get("quantity", 1)),
            "image": image if isinstance(image, str) and image.startswith("https://") else ""}


def _variation(line):
    color, size = classify_variation(line["code"], line["sku"], {})
    # Match the sales view: sleeve length is a style, not part of the colour.
    color = re.sub(r"\(\s*(?:dài|dai|cộc|coc|ngắn|ngan)\s+tay\s*\)", "", color, flags=re.I).strip() or UNKNOWN_COLOR
    return ("Chưa rõ màu" if color == UNKNOWN_COLOR else color, "Chưa rõ size" if size == UNKNOWN_SIZE else size)


def _count_products(products, lines):
    # Never add up SKU counts to infer a product count. One order may have multiple sizes.
    groups = set()
    for line in lines:
        code = line["code"]
        if not code:
            continue
        color, size = _variation(line)
        groups.update(((code, "", ""), (code, color, ""), (code, "", size), (code, color, size)))
    products.update(groups)


def order_data(orders, mapping, wanted, start, end, basis, *, personal=False):
    """Aggregate delivered items and keep buyer IDs internal to this shop and request."""
    totals = {key: Counter() for key in ("day", "delivered", "resolved", "province", "carrier", "code", "variant")}
    products, histories = Counter(), defaultdict(list)
    index, missing = {}, 0
    for order in orders:
        oid, placed = str(order["id"]), _day(order["create_time"])
        cancelled = order.get("status") in CANCELLED
        cancelled_at = int(order.get("cancel_time") or 0)
        event = _day(cancelled_at)
        if basis == "event":
            if not event:
                missing += 1
                continue
            if not start <= event <= end:
                continue
        region, province = _province(order)
        seen, lines, removed, kept = set(), [], [], []
        for item in order.get("line_items") or []:
            uid = item.get("id")
            if uid and uid in seen:
                continue
            seen.add(uid)
            line = _line(item, mapping)
            lines.append(line)
            if cancelled or item.get("display_status") in CANCELLED or item.get("package_status") in CANCELLED:
                removed.append((item, line))
            else:
                kept.append(line)
        first = removed[0][0] if removed else {}
        carrier = str(order.get("shipping_provider") or first.get("shipping_provider_name") or
                      next((i.get("shipping_provider_name") for i in order.get("line_items") or [] if i.get("shipping_provider_name")), ""))
        delivered_at = int(order.get("delivery_time") or 0)
        delivered = delivered_at > 0 or order.get("status") in {"DELIVERED", "COMPLETED"}
        buyer = str(order.get("user_id") or "").strip() if personal and basis == "placed" else ""
        if not buyer.strip("0") or "*" in buyer or buyer.lower() in {"unknown", "null", "none", "-", "masked", "anonymous"}:
            buyer = ""
        if buyer:
            histories[buyer].append({"order": oid, "day": placed, "delivered": delivered,
                                     "codes": sorted({i["code"] for i in lines if i["code"]})})
        if basis == "placed":
            totals["day"][placed] += 1
            if delivered:
                totals["delivered"][placed] += 1
                totals["resolved"][placed] += 1
                _count_products(products, lines if cancelled else kept)
            if province:
                totals["province"][province] += 1
            if carrier:
                totals["carrier"][carrier] += 1
            totals["code"].update({i["code"] for i in lines if i["code"]})
            totals["variant"].update({i["code"] + " · " + i["sku"] for i in lines if i["code"] and i["sku"]})
        if not cancelled and not removed and oid not in wanted:
            continue
        reason = str(order.get("cancel_reason") or first.get("cancel_reason") or "")
        actor = str(order.get("cancellation_initiator") or first.get("cancel_user") or "")
        collected_at = int(order.get("collection_time") or 0)
        address = order.get("recipient_address") or {}
        recipient = str(address.get("name") or "").strip()[:150] if personal and isinstance(address, dict) else ""
        index[oid] = {"placed": placed, "event": event, "carrier": carrier, "region": region, "province": province,
                      "buyer": buyer, "recipient": recipient, "saleLines": lines if cancelled else kept,
                      "delivered": delivered, "deliveredAt": delivered_at,
                      "collected": collected_at > 0 and (not cancelled_at or collected_at <= cancelled_at),
                      "actor": actor, "reason": reason, "lines": lines, "removed": [i for _, i in removed],
                      "cancelled": cancelled, "partial": not cancelled and bool(removed)}
    return {"totals": totals, "index": index, "missing": missing, "products": products, "histories": histories}


def _outcomes(rows, by_id, basis):
    """One final delivery outcome per shop/order. Keep all request rows for the detail drawer."""
    grouped = defaultdict(list)
    for row in rows:
        grouped[row["shop"], row["order"]].append(row)
    for (sid, oid), entries in grouped.items():
        shop = by_id.get(sid)
        order = shop["index"].get(oid) if shop else None
        delivered = bool(order and order["delivered"])
        recovered = any(r["kind"] == "redelivered" for r in entries)
        shipping = [r for r in entries if r["kind"] in ("cancel", "failed") and not r["partial"]]
        outcome = "redelivered" if recovered or delivered else _delivery_outcome(order, shipping)
        for r in shipping:
            r["kind"] = outcome
            reasons = (r["reason"], order["reason"] if order else "")
            r["refusal"] = outcome == "failed" and any(_buyer_refused(reason) for reason in reasons)
        if basis == "placed" and order and not delivered:
            if recovered:
                shop["totals"]["delivered"][order["placed"]] += 1
                _count_products(shop["products"], order["saleLines"])
            if recovered or (shipping and outcome == "failed"):
                shop["totals"]["resolved"][order["placed"]] += 1
        for r in entries:
            requested = r.pop("requestedTime", None)
            if r["kind"] in (rules.RETURN_WITH_GOODS, rules.REGULAR_REFUND):
                # A denied request still measures customer intent. A withdrawal is separate.
                after = (delivered or recovered) and (not order or not order["deliveredAt"]
                                                      or (requested is not None and requested >= order["deliveredAt"]))
                r["inRate"] = not r["withdrawn"] and (basis == "event" or bool(after))
                # Keep the historical cohort flag. Only verified requests enter displayed rates.
                if basis == "placed" and not r["withdrawn"] and (delivered or recovered):
                    if not order or not order["deliveredAt"] or not requested:
                        r["rateIssue"] = "Thiếu thời điểm giao hoặc yêu cầu hoàn"
            else:
                r["inRate"] = r["kind"] in ("failed", "cancel") and not r["partial"]


def _analysis(rows, shops):
    # Only buyers represented in this report get a temporary reference. Never match by name.
    customers = {}
    for row in rows:
        shop = shops.get(row["shop"])
        order = shop["index"].get(row["order"]) if shop else None
        if not order:
            continue
        row["recipient"] = order["recipient"]
        buyer = order["buyer"]
        if not buyer:
            continue
        key = (row["shop"], buyer)
        if key not in customers:
            customers[key] = {"ref": len(customers) + 1, "history": shop["histories"][buyer]}
        row["customerRef"] = customers[key]["ref"]
        if row["kind"] == "redelivered":
            for item in customers[key]["history"]:
                if item["order"] == row["order"]:
                    item["delivered"] = True
    return list(customers.values())


def _match_line(line, sold):
    """Only enrich a return when its original identifiers agree with the sale."""
    code, seller = line["code"], line["seller"]
    candidates = [i for i in sold if seller and seller == i["seller"]]
    same_code = [i for i in sold if code and i["code"] == code]
    line["codeMatched"] = bool(same_code)
    line["variantMatched"] = False
    if candidates and code and not any(i["code"] == code for i in candidates):
        line["codeMatched"] = False
        line["matchIssue"] = "Mã sản phẩm khác đơn bán"
        return
    choices = candidates or same_code
    if code:
        choices = [i for i in choices if i["code"] == code]
    if seller and not candidates and any(i["seller"] for i in choices):
        line["matchIssue"] = "Mã SKU người bán không khớp"
        return
    if line["sku"]:
        exact = [i for i in choices if i["sku"] == line["sku"]]
        compatible = exact or [i for i in choices if _variation(i) == _variation(line)]
        if not compatible and choices:
            line["matchIssue"] = "Phân loại khác đơn bán"
            if len(choices) == 1:
                line["soldSku"] = choices[0]["sku"]
            return
        choices = compatible
    elif not candidates:
        return
    if not choices or len({(i["code"], _variation(i)) for i in choices}) != 1:
        return
    found = choices[0]
    if not found["code"]:
        return
    line["codeMatched"] = True
    for field in ("code", "sku", "image", "name"):
        line[field] = found[field] or line[field]
    color, size = _variation(found)
    if color != "Chưa rõ màu" and size != "Chưa rõ size":
        line.update(variantMatched=True, color=color, size=size)


def combine(shops, cases, start, end, basis):
    names = defaultdict(list)
    for s in shops:
        if s["name"]:
            names[s["name"].strip().casefold()].append(s["id"])
    by_id = {s["id"]: s for s in shops}
    rows, known = [], set()
    missing = sum(s["missing"] for s in shops)
    for case in cases:
        raw, oid = case["shop"].strip(), case["order"]
        matches = names.get(raw.casefold(), [])
        shop = raw if raw in by_id else matches[0] if len(matches) == 1 else None
        # Never join by order number alone when a shop is absent or ambiguous.
        original = by_id[shop]["index"].get(oid) if shop else None
        base = original or {}
        placed = base.get("placed") or case["placed"]
        day = placed if basis == "placed" else case["event"]
        if not day:
            missing += 1
            continue
        if not start <= day <= end:
            continue
        if case["kind"] in ("failed", "redelivered", "cancel"):
            known.add((shop, oid))
        lines = case["lines"]
        for line in lines:
            _match_line(line, base.get("saleLines", []))
        rows.append({**case, "shop": shop or "local:" + raw, "shopName": by_id[shop]["name"] if shop else raw,
                     "reason": case["reason"] or base.get("reason", ""), "carrierMatched": bool(base.get("carrier")),
                     "day": day, "placed": placed, "matched": bool(original), "carrier": base.get("carrier") or case["carrier"],
                     "province": base.get("province"), "region": base.get("region"), "actor": base.get("actor", ""),
                     "lines": lines or (base.get("lines", []) if case["kind"] in ("failed", "redelivered", "cancel") else [])})
    for s in shops:
        for oid, o in s["index"].items():
            if not (o["cancelled"] or o["partial"]) or (s["id"], oid) in known:
                continue
            rows.append({"shop": s["id"], "shopName": s["name"], "order": oid, "matched": True,
                         "day": o["placed"] if basis == "placed" else o["event"], "placed": o["placed"], "event": o["event"],
                         "kind": "cancel", "actor": o["actor"], "reason": o["reason"],
                         "province": o["province"], "region": o["region"], "carrier": o["carrier"],
                         "lines": o["removed"], "partial": o["partial"], "status": "Hủy một phần" if o["partial"] else "Đã hủy"})
    _outcomes(rows, by_id, basis)
    customers = _analysis(rows, by_id)
    for shop in shops:
        shop["productBases"] = [{"code": code, "color": color, "size": size, "delivered": count}
                                for (code, color, size), count in shop.get("products", {}).items()]
    return {"rows": sorted(rows, key=lambda r: r["day"], reverse=True), "missingDates": missing,
            "customers": customers,
            "shops": [{k: s.get(k) for k in ("id", "name", "totals", "ok", "issue", "productBases")} for s in shops]}
