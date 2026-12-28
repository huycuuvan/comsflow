"""Cost audit. Expense signs are positive, credits are negative, amounts are VND."""
from collections import Counter, defaultdict
from statistics import median
import re

from .common import as_num, date_range, norm
from .tiktok import TAX_FEE_ALIASES
from .tiktok_product import _allocate


SHIPPING = "Vận chuyển"
OTHER = "Chênh lệch chưa tách"
FEE_COLUMNS = {
    "Phí giao dịch": TAX_FEE_ALIASES["transaction"],
    "Hoa hồng sàn": TAX_FEE_ALIASES["platformCommission"],
    "Phí xử lý đơn hàng": TAX_FEE_ALIASES["orderHandling"],
    "Phí hạ tầng": ["Phí hạ tầng", "Phí cơ sở hạ tầng"],
    "Phí giao hàng thất bại": ["Phí giao hàng thất bại", "Phí vận chuyển giao hàng thất bại"],
    "Phí trả hàng do lỗi người mua": ["Phí trả hàng do lỗi người mua"],
    "Hoa hồng liên kết": ["Hoa hồng liên kết", "Hoa hồng tiếp thị liên kết"],
    "Hoa hồng quảng cáo liên kết": ["Hoa hồng liên kết Quảng cáo cửa hàng"],
    "Hoa hồng đối tác": ["Hoa hồng của đối tác liên kết"],
    "Hoa hồng quảng cáo đối tác": ["Hoa hồng quảng cáo của cửa hàng của Đối tác liên kết",
                                    "Hoa hồng quảng cáo của đối tác liên kết"],
    "Voucher GMV Max": ["Voucher GMV Max"],
    "Dịch vụ Flash Sale": ["Phí dịch vụ Flash Sale"],
    "Phí dịch vụ Voucher Xtra": ["Phí dịch vụ Voucher Xtra"],
    "Phí dịch vụ miễn phí vận chuyển": ["Phí dịch vụ miễn phí vận chuyển"],
    "Phí dịch vụ bảo đảm vận chuyển": ["Phí dịch vụ bảo đảm vận chuyển"],
    "Điều chỉnh": TAX_FEE_ALIASES["adjustment"],
}
SHIPPING_COLUMNS = {
    "Phí vận chuyển thực tế": TAX_FEE_ALIASES["sellerShippingActual"],
    "Chiết khấu vận chuyển của sàn": ["Chiết khấu phí vận chuyển của nền tảng", *TAX_FEE_ALIASES["sellerShippingReduction"]],
    "Khách trả phí vận chuyển": ["Chi phí vận chuyển của khách hàng", "Phí vận chuyển khách hàng trả"],
    "Phí vận chuyển trả hàng": TAX_FEE_ALIASES["sellerReturnShipping"],
    "Hoàn phí vận chuyển cho khách": ["Phí vận chuyển của khách hàng được hoàn lại"],
    "Trợ cấp giao hàng thất bại": ["Trợ cấp giao hàng không thành công", "Trợ cấp giao hàng thất bại"],
    "Phí vận hành logistic": ["Phí vận hành logistic", "Phí vận hành logistics"],
    "Phí vận chuyển hàng trả": ["Phí vận chuyển hàng trả"],
}
ADJUSTMENT_COLUMNS = {
    "Bồi thường vận chuyển và kho vận": ["Bồi thường do vận chuyển-kho vận", "Bồi thường do vận chuyển - kho vận"],
    "Bồi thường do khách không hài lòng": ["Bồi thường do không hài lòng", "Bồi thường do khách không hài lòng"],
    "Bồi thường dịch vụ khách hàng": ["Bồi thường dịch vụ khách hàng"],
    "Hoàn tiền sau điều chỉnh thuế": ["Hoàn tiền sau điều chỉnh thuế", "Hoàn tiền sau điều chỉnh thuế TNDN",
                                      "Hoàn tiền sau điều chỉnh thuế (TNDN)"],
    "Truy thu do tranh chấp thanh toán": ["Truy thu do tranh chấp thanh toán", "Truy thu thanh toán"],
    "Phạt vi phạm chính sách": ["Phạt vi phạm chính sách", "Phí phạt vi phạm nền tảng"],
    "Hoàn phí giới thiệu": ["Hoàn phí giới thiệu"],
    "Hoàn phí vận chuyển": ["Hoàn phí vận chuyển"],
    "Điều chỉnh phí vận chuyển": ["Điều chỉnh phí vận chuyển"],
    "Điều chỉnh hoa hồng sàn": ["Điều chỉnh hoa hồng sàn"],
    "Bồi hoàn hoa hồng sàn": ["Bồi hoàn hoa hồng sàn"],
    "Phí vận chuyển hàng mẫu": ["Phí vận chuyển hàng mẫu"],
    "Thưởng nhiệm vụ nhà bán hàng": ["Thưởng nhiệm vụ nhà bán hàng"],
}
EARLY = re.compile(r"(?:^|_)(?:EARLY_(?:SETTLEMENT|PAYMENT|PAYOUT|WITHDRAWAL)|ADVANCE_PAYMENT|ACCELERATED_SETTLEMENT"
                   r"|PAYMENT_IN_ADVANCE|SETTLEMENT_ADVANCE|QUYET_TOAN_SOM|NHAN_TIEN_TRUOC|UNG_TRUOC)(?:_|$)")


def is_advance(name):
    return bool(EARLY.search(re.sub(r"[^A-Z0-9]+", "_", norm(name))))


def operating_payload(payload):
    """Remove signed cash advances embedded in an order without changing the stored source."""
    excluded = principal = 0
    for key, value in payload.items():
        label = norm(key)
        if is_advance(label):
            excluded += as_num(value)
            if not re.search("PHI|FEE|CHARGE", label):
                principal += as_num(value)
    if not excluded and not principal:
        return payload
    row = dict(payload)
    for k, v in payload.items():
        if norm(k) == "SO TIEN QUYET TOAN UOC TINH":
            row[k] = as_num(v) - excluded
        elif norm(k) in ("DIEU CHINH", "SO TIEN DIEU CHINH", "DIEU CHINH PHI", "PHI DIEU CHINH") and v not in (None, ""):
            row[k] = as_num(v) - principal
    return row


def period_fees(payloads, rate):
    """Explain the net settlement gap, never deduct its components again."""
    rows = []
    cumulative = Counter()

    # Round each category cumulatively so thousands of half-dong amounts don't create fictitious fees.
    def scale(name, value):
        before = round(cumulative[name] * rate)
        cumulative[name] += value
        return round(cumulative[name] * rate) - before

    for payload in payloads:
        raw = {norm(k): v for k, v in operating_payload(payload).items()}

        def get(names):
            return next((raw[norm(k)] for k in names if raw.get(norm(k)) not in (None, "")), None)

        revenue = as_num(get(["Tổng doanh thu"]))
        if revenue <= 0 or norm(get(["Loại giao dịch"]) or "Đơn hàng") != "DON HANG":
            continue

        def parts(columns, parent, other):
            amounts = {name: as_num(value) for name, aliases in columns.items()
                       if (value := get(aliases)) is not None}
            total = sum(amounts.values())
            if parent is not None and as_num(parent) != total:
                amounts[other] = as_num(parent) - total
            return sum(amounts.values()), {name: scale(name, value) for name, value in amounts.items()}

        ship = get(["Phí vận chuyển của người bán", *TAX_FEE_ALIASES["sellerShippingEstimated"]])
        freight, shipping = parts(SHIPPING_COLUMNS, ship, "Vận chuyển chưa tách")
        adjustment, adjustments = parts(ADJUSTMENT_COLUMNS, get(FEE_COLUMNS["Điều chỉnh"]), "Điều chỉnh chưa tách")
        raw_fees = {k: -as_num(get(names)) for k, names in FEE_COLUMNS.items() if k != "Điều chỉnh"}
        gap = revenue - as_num(get(["Số tiền quyết toán ước tính"]))
        raw_fees[OTHER] = gap - sum(raw_fees.values()) + freight + adjustment
        fee = {k: scale(k, v) for k, v in raw_fees.items()}
        fee[SHIPPING] = -sum(shipping.values())
        fee["Điều chỉnh"] = -sum(adjustments.values())
        review = {OTHER: -fee[OTHER], "Vận chuyển chưa tách": shipping.get("Vận chuyển chưa tách", 0),
                  "Điều chỉnh chưa tách": adjustments.get("Điều chỉnh chưa tách", 0)}
        rows.append({"order": str(get(["ID đơn hàng/điều chỉnh", "ID đơn hàng liên quan"]) or ""),
                     "review": review,
                     "shippingParts": shipping, "adjustments": adjustments, "date": get(["Ngày tạo giao dịch"]),
                     "revenue": round(revenue * rate), "fees": fee})
    return rows


def fee_ledger(payloads, rate):
    """One signed entry per line. Keep component amounts separate from their parent."""
    for row in period_fees(payloads, rate):
        fees = row["fees"]
        yield {"order_id": row["order"], "date": str(row["date"] or "")[:10], "revenue": row["revenue"],
               "needsReview": any(row["review"].values()),
               "shipping": -fees.pop(SHIPPING), "shippingParts": row["shippingParts"],
               "adjustment": -fees.pop("Điều chỉnh"), "adjustments": row["adjustments"],
               "fees": {name: -amount for name, amount in fees.items() if amount}}


def audit(rows, target):
    grouped = {}
    review = defaultdict(list)
    for i, row in enumerate(rows):
        # Keep the original signed lines, including opposite entries on the same order.
        for name, amount in row.get("review", {}).items():
            if amount:
                review[name].append({"order": row["order"], "amount": amount, "revenue": row["revenue"]})
        key = row["order"] or ("line", i)
        order = grouped.setdefault(key, {"order": row["order"], "revenue": 0, "fees": Counter()})
        order["revenue"] += row["revenue"]
        order["fees"].update(row["fees"])
    amounts = [r["fees"][SHIPPING] for r in grouped.values() if r["order"] and r["fees"][SHIPPING] > 0]
    baseline = round(median(amounts)) if len(amounts) >= 5 else None
    parts = defaultdict(list)
    high = []
    for row in grouped.values():
        ship = row["fees"][SHIPPING]
        if baseline and row["order"] and ship >= 2 * baseline:
            high.append({"order": row["order"], "amount": ship, "revenue": row["revenue"]})
        for name, value in row["fees"].items():
            if value:
                parts[name].append({"order": row["order"], "amount": value, "revenue": row["revenue"]})
    groups = [{"name": name, "amount": sum(x["amount"] for x in lines),
               "lines": sorted(lines, key=lambda x: -abs(x["amount"]))} for name, lines in parts.items()]
    diff = target - sum(g["amount"] for g in groups)
    if diff:
        groups.append({"name": "Chênh lệch đối chiếu / làm tròn", "amount": diff, "lines": []})
    pending = [{"name": name, "amount": sum(l["amount"] for l in lines), "lines": lines}
               for name, lines in review.items()]
    return {"groups": sorted(groups, key=lambda x: -abs(x["amount"])), "shippingHigh": high, "median": baseline,
            "review": pending}


def statement(rows):
    """Signed TikToday data. Unidentified transactions block reconciliation."""
    fees = []
    ads = advance = revenue = adjustments = 0
    unknown = set()
    for row in rows:
        kind = row["type"]
        settlement = round(row["settlement"])
        total = round(row["fee"])
        parts = Counter()
        review = Counter()
        if kind == "ORDER":
            embedded_ads = sum(row.get("adsParts", {}).values())
            if settlement != round(row["revenue"] + row["shipping"] + row["adjustment"] + row["fee"] + embedded_ads):
                unknown.add("Đơn chưa khớp số tiền")
                continue
            ads -= embedded_ads
            revenue += round(row["revenue"])
            adjustments += round(row["adjustment"])
            review["Điều chỉnh chưa tách"] = round(row["adjustment"])
            for part in row["fees"]:
                parts[part["name"]] -= round(part["amount"])
                if "chưa xác định" in part["name"]:
                    review[part["name"]] += round(part["amount"])
            parts["Phí và thuế chưa tách"] += -total - sum(parts.values())
            review["Phí và thuế chưa tách"] = -parts["Phí và thuế chưa tách"]
            shipping = row.get("shippingParts", {})
            review.update({k: v for k, v in shipping.items() if "chưa xác định" in k})
            review["Vận chuyển chưa tách"] = round(row["shipping"]) - sum(shipping.values())
            parts[SHIPPING] -= round(row["shipping"])
        elif row.get("adjustmentLabel"):
            adjustments += settlement
            if kind == "OTHER_ADJUSTMENT":
                review["Điều chỉnh khác"] = settlement
        elif kind == "GMV_PAYMENT_FOR_ADS":
            ads -= settlement
            continue
        elif EARLY.search(kind):
            if re.search("FEE|CHARGE", kind):
                parts["Phí nhận tiền trước"] -= settlement
            elif re.search("DISBURSE|REPAY|RECOVER|RECOUP|PAYBACK|RELEASE", kind):
                advance += settlement - total
                parts["Phí nhận tiền trước"] -= total
            else:
                unknown.add(kind)
        else:
            unknown.add(kind or "Thiếu loại giao dịch")
        fees.append({"order": row["order_id"], "revenue": round(row["revenue"]), "fees": parts, "review": review})
    if unknown:
        return {"unknown": sorted(unknown)}
    platform = sum(sum(r["fees"].values()) for r in fees)
    return {"unknown": [], "audit": audit(fees, platform), "platform": platform, "ads": ads,
            "advance": advance, "net": revenue - platform - ads + adjustments,
            "settlement": sum(round(r["settlement"]) for r in rows)}


def campaigns(rows, start, end):
    result = []
    for row in rows:
        a, b = row.get("periodStart"), row.get("periodEnd")
        if not a or not b or b < start or a > end:
            continue
        partial = a < start or b > end
        days = len(date_range(a, b))
        if not days:
            continue
        share = len(date_range(max(a, start), min(b, end))) / days
        # Period totals do not establish daily campaign outcomes.
        name = str(row.get("name") or "").strip() or "Chưa có tên chiến dịch"
        result.append({"name": name, "code": row.get("code"), "from": a, "to": b,
                       "spend": round(row["spend"] * share), "partial": partial,
                       "orders": None if partial or not row.get("orders") else round(row["orders"]),
                       "gross": None if partial or not row.get("gross") else round(row["gross"])})
    return sorted(result, key=lambda x: -x["spend"])


def cost_totals(report):
    t, analysis = report["total"], report["productAnalysis"]
    daily, ads = report["daily"], report["ads"]
    has_data = bool(daily)
    covered = set(ads["covered_days"])
    ads_ok = (has_data and ads["source"] != "manual" and not report["quality"]["ads_missing"]
              and all(d["date"] in covered for d in daily) and round(t["adsRaw"]) == round(ads["pool"] or 0))
    costs_ok = has_data and not report["quality"]["cost_warnings"] and not any(x["unmatched"] for x in report["audit"])
    extra = sum(row["amount"] for row in analysis["expenses"])
    ops_ok = has_data and not analysis["pending"]
    net = round(t["gmvAfter"])
    values = {"platform": round(t["gmvAfter"] - t["settleAfter"]) if has_data else None,
              "tax": round(t["taxDeduction"]) if has_data else None,
              "ads": round(t["adsActual"]) if ads_ok else None,
              "cogs": round(t["cogsAfter"]) if costs_ok else None,
              "ops": round(t["ops"] + extra) if ops_ok else None}
    total = sum(values.values()) if None not in values.values() else None
    known = all(line["order"] for p in analysis["products"] for line in p["lines"])
    count = analysis["orders"] if known else None
    return {**values, "net": net if has_data else None, "total": total,
            "profit": round(t["profitAfter"] - extra) if total is not None else None, "orders": count,
            "perOrder": round(total / count) if total is not None and count else None}


def period(report, payloads, video, dates):
    totals = cost_totals(report)
    t, analysis = report["total"], report["productAnalysis"]
    ads, days = report["ads"], report["daily"]
    extra = _allocate(sum(row["amount"] for row in analysis["expenses"]), [d["gmvAfter"] for d in days])
    by_day = {}
    for i, d in enumerate(days):
        by_day[d["date"]] = {
            "net": round(d["gmvAfter"]), "platform": round(d["gmvAfter"] - d["settleAfter"]),
            "cogs": round(d["cogsAfter"]) if totals["cogs"] is not None else None,
            "ads": round(d["adsActual"]) if totals["ads"] is not None else None,
            "tax": round(d["taxDeduction"]), "ops": round(d["ops"] + extra[i]) if totals["ops"] is not None else None,
        }
    products = []
    for p in analysis["products"]:
        products.append({"code": p["code"], "orders": p["orders"], "qty": p["qty"],
                         "net": round(p["revenue"]), "platform": round(p["fees"]),
                         **{k: round(p[k]) if totals[k] is not None and p[k] is not None else None
                            for k in ("cogs", "ads", "ops", "tax", "profit")}})
    sources = {}
    for row in ads["periods"]:
        a, b = row["from"], row["to"]
        share = len(date_range(max(report["from"], a), min(report["to"], b))) / len(date_range(a, b))
        key = "video" if row["kind"] == "campaignRows" else "live"
        sources[key] = sources.get(key, 0) + row["spend"] * share

    return {"totals": totals, "covered": len(days), "adsDays": len(ads["covered_days"]),
            "daily": [{"date": day, **by_day.get(day, {})} for day in dates],
            "products": sorted(products, key=lambda p: -p["net"]),
            "allocation": analysis["expenses"], "audit": report["audit"],
            "feeAudit": audit(period_fees(payloads, 1 - report["assumptions"]["returnRate"]), totals["platform"] or 0),
            "campaigns": campaigns(video, report["from"], report["to"]),
            "source": ads["source"], "sources": {k: round(v) for k, v in sources.items()},
            "vat": round(t["adsTax"]) if totals["ads"] is not None else None}
