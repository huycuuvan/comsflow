"""Read-only client for TikToday (openapi.tiktoday.vn), a third-party service in front of TikTok Shop.

Orders are turned into the same rows as the TikTok order export, so the production sales import can read them.
Buyer data (name, phone, address, messages) is never picked up: only the columns below leave this module.
"""
from __future__ import annotations

import time
from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
from decimal import Decimal, InvalidOperation
from typing import Any, Iterator

import httpx
from fastapi import HTTPException

from ..core.config import get_settings
from ..engines import production_sales as sales
from ..engines import tiktok_costs

VN_TZ = timezone(timedelta(hours=7))
PAGE_SIZE = 100
_CANCELLED_UNIT = "CANCELLED"
RATE_LIMIT_TRIES = 4


class TikTodayError(Exception):
    pass


def _retry_after(res: httpx.Response) -> float | None:
    """Seconds to wait when the refusal is about speed (not about quota), else None."""
    if res.status_code != 429:
        return None
    try:
        if res.json().get("code") != "RATE_LIMITED":
            return None
        return min(float(res.headers.get("Retry-After", "1")), 30.0)
    except (ValueError, AttributeError):
        return None


def _vnd(value):
    try:
        number = Decimal(str(value))
        if number.is_finite() and number == number.to_integral_value() and abs(number) < 2**53:
            return int(number)
    except InvalidOperation:
        pass
    raise TikTodayError("Số tiền TikToday không hợp lệ hoặc không phải số nguyên VND.")


def with_empty_list(data, field):
    """A search with no result comes back without its list at all, only ``total_count`` 0."""
    if isinstance(data, dict) and field not in data and str(data.get("total_count")) == "0":
        return {**data, field: []}
    return data


def finance_pages(client, path, field, params):
    """Follow opaque TikToday tokens. Never present an incomplete statement as final."""
    seen, rows = set(), []
    count = None
    totals = {}
    checks = {"total_settlement_amount": "settlement_amount"} if field == "transactions" else {}
    if path.endswith("/unsettled"):
        checks = {"sum_est_settlement_amount": "est_settlement_amount", "sum_est_revenue_amount": "est_revenue_amount"}
    identifiers = set()
    for _ in range(100):
        data = with_empty_list(client._call("GET", path, params={**params, "page_size": PAGE_SIZE}), field)
        if not isinstance(data, dict) or not isinstance(data.get(field), list):
            raise TikTodayError("TikToday chưa trả danh sách hợp lệ. Hãy thử lại sau.")
        if not all(isinstance(row, dict) for row in data[field]):
            raise TikTodayError("TikToday trả dòng dữ liệu không hợp lệ.")
        if data.get("total_count") is not None:
            if count is not None and count != str(data["total_count"]):
                raise TikTodayError("Số dòng thay đổi khi tải. Hãy đọc lại sao kê.")
            count = str(data["total_count"])
        for control, column in checks.items():
            if data.get(control) is not None:
                amount = _vnd(data[control])
                if column in totals and totals[column] != amount:
                    raise TikTodayError("Tổng tiền thay đổi khi tải. Hãy đọc lại sao kê.")
                totals[column] = amount
        for row in data[field]:
            identity = row.get("id") or row.get("transaction_id")
            if identity is not None:
                if str(identity) in identifiers:
                    raise TikTodayError("Dữ liệu bị trùng giữa các trang. Hãy đọc lại sao kê.")
                identifiers.add(str(identity))
        rows.extend(data[field])
        token = data.get("next_page_token")
        if not token:
            if count is not None and count != str(len(rows)):
                raise TikTodayError("Số dòng chưa khớp TikToday. Chưa thể đối chiếu.")
            for column, amount in totals.items():
                if column == "est_revenue_amount":
                    actual = sum(_vnd(r[column]) for r in rows if r.get(column) is not None)
                    if amount != actual:
                        raise TikTodayError("Doanh thu tạm tính không khớp tổng TikToday.")
                elif amount != sum(_vnd(r.get(column)) for r in rows):
                    raise TikTodayError("Tổng giao dịch không khớp số quyết toán TikToday.")
            return rows
        if not isinstance(token, str) or token in seen:
            raise TikTodayError("TikToday trả lặp trang. Hãy tải lại sao kê.")
        seen.add(token)
        params = {**params, "page_token": token}
    raise TikTodayError("Vượt giới hạn 100 trang. Chưa thể xác nhận đủ dữ liệu.")


class Client:
    def __init__(self, key: str, base_url: str, http: httpx.Client | None = None):
        if not key:
            raise TikTodayError("Chưa có key: thêm TIKTODAY_API_KEY vào backend/.env.")
        self._http = http or httpx.Client(timeout=30.0)
        self._base = base_url.rstrip("/")
        self._headers = {"Authorization": f"Bearer {key}"}
        self.quota_left: str | None = None
        self.throttle = None  # called before every request by callers that send many at once

    def _call(self, method: str, path: str, **kw: Any) -> Any:
        for attempt in range(1, RATE_LIMIT_TRIES + 1):
            if self.throttle:
                self.throttle()
            try:
                res = self._http.request(method, f"{self._base}{path}", headers=self._headers, **kw)
            except httpx.HTTPError as e:
                raise TikTodayError(f"Không kết nối được TikToday ({type(e).__name__}).") from None
            wait = _retry_after(res)
            if wait is None or attempt == RATE_LIMIT_TRIES:
                break
            time.sleep(wait)  # sent too fast: a long sync reads many pages, and a refused one costs no quota
        self.quota_left = res.headers.get("X-Quota-Remaining", self.quota_left)
        try:
            body = res.json()
        except ValueError:
            body = None
        if not isinstance(body, dict):  # the gateway answers with an HTML page when the key header is missing or blocked
            raise TikTodayError(f"TikToday trả lỗi {res.status_code} không kèm dữ liệu (thiếu key hoặc bị chặn).")
        if res.status_code != 200 or body.get("code") != "OK":
            data = body.get("data")
            reason = data.get("reason") if isinstance(data, dict) else None
            raise TikTodayError(" · ".join(str(x) for x in (res.status_code, body.get("code"), reason, body.get("message"), body.get("request_id")) if x))
        return body.get("data")

    def shops(self) -> list[dict]:
        return [{"shop_id": str(s.get("shop_id", "")), "shop_name": s.get("shop_name") or "", "region": s.get("region") or "",
                 "connected_at": s.get("connected_at") or ""} for s in self._call("GET", "/shop/v1/shops") or []]

    def link(self) -> dict:
        """One-time address the shop owner opens to let TikToday read the shop (valid 24 hours)."""
        made = self._call("POST", "/shop/v1/links") or {}
        return {"authorize_url": made.get("authorize_url") or "", "expires_at": made.get("expires_at") or ""}

    def products(self, shop_id: str) -> dict:
        return self._call("POST", f"/shop/v1/shops/{shop_id}/products/search", params={"page_size": PAGE_SIZE}, json={}) or {}

    def all_products(self, shop_id: str, status: str = "") -> list[dict]:
        """Every product of the shop, page by page, optionally of one status only."""
        out, token, seen = [], "", set()
        for _ in range(100):
            data = self._call("POST", f"/shop/v1/shops/{shop_id}/products/search",
                              params={"page_size": PAGE_SIZE, **({"page_token": token} if token else {})}, json={}) or {}
            out += [p for p in data.get("products") or [] if not status or p.get("status") == status]
            token = data.get("next_page_token") or ""
            if not token:
                return out
            if token in seen:
                break
            seen.add(token)
        raise TikTodayError("Chưa đọc đủ danh sách sản phẩm của shop.")

    def product(self, shop_id: str, product_id: str) -> dict:
        """One product with its colours and sizes (the search result does not carry them)."""
        return self._call("GET", f"/shop/v1/shops/{shop_id}/products/{product_id}") or {}

    def statements(self, shop_id: str, **period: int) -> dict:
        rows = finance_pages(self, f"/shop/v1/shops/{shop_id}/finance/statements", "statements",
                             {"sort_field": "statement_time", "sort_order": "DESC", **period})
        for row in rows:
            _vnd(row.get("settlement_amount"))
            if row.get("currency", "VND") != "VND" or not str(row.get("id", "")).isdigit():
                raise TikTodayError("Không xác định được mã sao kê hoặc đơn vị VND.")
        return {"statements": rows}

    def statement_transactions(self, shop_id: str, statement_id: str) -> dict:
        raw = finance_pages(self, f"/shop/v1/shops/{shop_id}/finance/statements/{statement_id}/transactions",
                            "transactions", {"sort_field": "order_create_time"})
        if not raw or any(r.get("settlement_amount") in (None, "") or r.get("currency", "VND") != "VND" for r in raw):
            raise TikTodayError("Thiếu giao dịch hoặc số quyết toán VND. Hãy kiểm tra lại sao kê.")
        for row in raw:
            for key in ("settlement_amount", "fee_tax_amount", "revenue_amount", "shipping_cost_amount", "adjustment_amount"):
                if row.get(key) is not None:
                    _vnd(row[key])
            if row.get("type") == "ORDER" and row.get("revenue_amount") is None:
                raise TikTodayError("Giao dịch thiếu doanh thu. Chưa thể kiểm tra phí.")
        return {"transactions": raw}

    def unsettled_period(self, shop_id: str, since: int, until: int) -> list[dict]:
        return finance_pages(self, f"/shop/v1/shops/{shop_id}/finance/unsettled", "transactions",
                             {"sort_field": "order_create_time", "sort_order": "ASC",
                              "search_time_ge": since, "search_time_lt": until})

    def unsettled(self, shop_id: str) -> dict:
        return self._call("GET", f"/shop/v1/shops/{shop_id}/finance/unsettled",
                          params={"sort_field": "order_create_time", "sort_order": "DESC", "page_size": PAGE_SIZE}) or {}

    def cancellations(self, shop_id: str, since: datetime, until: datetime):
        # An order cancelled in the period can have been updated again afterwards.
        # Read up to now, then filter on cancel_time, never on the last update day.
        params = {"page_size": PAGE_SIZE, "sort_field": "update_time", "sort_order": "ASC"}
        body = {"order_status": "CANCELLED", "update_time_ge": int(since.timestamp()),
                "update_time_lt": int(until.timestamp())}
        tokens, ids, expected = set(), set(), None
        for _ in range(500):
            data = with_empty_list(
                self._call("POST", f"/shop/v1/shops/{shop_id}/orders/search", params=params, json=body), "orders")
            if not isinstance(data, dict) or not isinstance(data.get("orders"), list):
                raise TikTodayError("Danh sách đơn hủy chưa hợp lệ.")
            if data.get("total_count") is not None:
                if expected is not None and expected != str(data["total_count"]):
                    raise TikTodayError("Số đơn hủy thay đổi trong lúc tải.")
                expected = str(data["total_count"])
            for order in data["orders"]:
                oid = str(order.get("id") or "")
                if not oid or oid in ids or order.get("status") != "CANCELLED":
                    raise TikTodayError("Đơn hủy trùng mã hoặc sai trạng thái.")
                ids.add(oid)
                yield order
            token = data.get("next_page_token")
            if not token:
                if expected is not None and str(len(ids)) != expected:
                    raise TikTodayError("Chưa đọc đủ đơn hủy.")
                return
            if not isinstance(token, str) or token in tokens:
                raise TikTodayError("Trang đơn hủy bị lặp.")
            tokens.add(token)
            params = {**params, "page_token": token}
        raise TikTodayError("Quá nhiều trang đơn hủy.")

    def orders(self, shop_id: str, since: datetime, until: datetime, max_pages: int = 20) -> tuple[list[dict], bool]:
        """Orders created in [since, until). The flag is False when ``max_pages`` stopped the reading early."""
        out: list[dict] = []
        token = ""
        for _ in range(max_pages):
            data = self._call("POST", f"/shop/v1/shops/{shop_id}/orders/search",
                              params={"page_size": PAGE_SIZE, **({"page_token": token} if token else {})},
                              json={"create_time_ge": int(since.timestamp()), "create_time_lt": int(until.timestamp())}) or {}
            out += data.get("orders") or []
            token = data.get("next_page_token") or ""
            if not token:
                return out, True
        return out, False


def sales_records(orders: list[dict]) -> list[dict]:
    """One record per order and SKU, with the column names of the TikTok export. The API lists one line item per unit
    (no quantity field is documented), so units are counted; a ``quantity`` field is honoured if one appears."""
    rows: dict[tuple[str, str], dict] = {}
    for o in orders:
        created = o.get("create_time")
        day = datetime.fromtimestamp(int(created), VN_TZ).date().isoformat() if created else ""
        for item in o.get("line_items") or []:
            key = (str(o.get("id", "")), str(item.get("sku_id") or item.get("id") or ""))
            row = rows.setdefault(key, {
                "Order ID": key[0], "SKU ID": key[1], "Product ID": str(item.get("product_id") or ""), "Order Status": str(o.get("status") or ""), "Created Time": day,
                "Seller SKU": item.get("seller_sku") or "", "Product Name": item.get("product_name") or "",
                "Variation": item.get("sku_name") or "", "Quantity": 0, "Sku Quantity of return": 0,
                "Cancelation/Return Type": "",
            })
            units = int(item.get("quantity") or 1)
            row["Quantity"] += units
            if _CANCELLED_UNIT in (item.get("display_status"), item.get("package_status")):
                row["Sku Quantity of return"] += units
    for row in rows.values():
        if row["Sku Quantity of return"] == row["Quantity"]:
            row["Cancelation/Return Type"] = "Cancel"
    return list(rows.values())


def preview_rows(orders: list[dict], color_maps: dict, known: set[tuple[str, str, str]], mapping: dict[str, str] | None = None) -> list[dict]:
    """The same records read with the sales-import rules, for looking at only. ``known`` holds (code, colour key, size);
    ``mapping`` names the internal code of a TikTok product and wins over what its title or Seller SKU says."""
    out = []
    for n, rec in enumerate(sales_records(orders)):
        try:
            row = sales.parse_sales_row(rec, str(n), color_maps, (mapping or {}).get(rec["Product ID"], ""))
        except ValueError as e:
            row = {"date": rec["Created Time"], "sku": "", "color": "", "size": "", "qty": rec["Quantity"], "kind": "unknown", "reason": str(e)}
        out.append({
            "order_id": rec["Order ID"], "date": row["date"], "status": rec["Order Status"], "product_name": rec["Product Name"],
            "variation": rec["Variation"], "seller_sku": rec["Seller SKU"], "code": row["sku"], "color": row["color"], "size": row["size"],
            "qty": row["qty"], "kind": row["kind"], "reason": row["reason"],
            "in_catalogue": row["kind"] == "single" and (row["sku"], sales.compact_key(row["color"]), row["size"]) in known,
        })
    return sorted(out, key=lambda r: (r["date"], r["order_id"]), reverse=True)


@contextmanager
def connect() -> Iterator[Client]:
    """A client with the server's key; TikToday's refusals reach the screen as a readable message."""
    settings = get_settings()
    try:
        with httpx.Client(timeout=30.0) as http:
            yield Client(settings.tiktoday_api_key, settings.tiktoday_url, http)
    except TikTodayError as e:
        raise HTTPException(422, {"message": str(e), "errors": []}) from None


# ---------------------------------------------------------------- what the screens show (listed fields only)

def _num(v: Any) -> float:
    try:
        return float(v or 0)
    except (TypeError, ValueError):
        return 0.0


def _day(ts: Any) -> str:
    return datetime.fromtimestamp(int(ts), VN_TZ).date().isoformat() if ts else ""


def _stock(sku: dict) -> int | None:
    if "inventory" not in sku:
        return None
    return sum(int(i.get("quantity") or 0) for i in sku.get("inventory") or [])


def _price(sku: dict) -> float:
    price = sku.get("price") or {}
    return _num(price.get("sale_price") or price.get("tax_exclusive_price"))


def _code(product: dict) -> str:
    seller = next((s.get("seller_sku") for s in product.get("skus") or [] if s.get("seller_sku")), "")
    code = sales.order_code(product.get("title") or "", seller)
    return "" if code == sales.UNKNOWN_CODE else code


def product_rows(products: list[dict], codes: set[str], mapping: dict[str, str] | None = None) -> list[dict]:
    out = []
    for p in products:
        skus = p.get("skus") or []
        prices = [x for x in map(_price, skus) if x]
        stocks = [x for x in map(_stock, skus) if x is not None]
        read, chosen = _code(p), (mapping or {}).get(str(p.get("id", "")), "")
        code = chosen or read
        out.append({"chosen": chosen, "read_code": read, "id": str(p.get("id", "")), "title": p.get("title") or "", "status": p.get("status") or "", "skus": len(skus),
                    "seller_skus": sum(1 for s in skus if s.get("seller_sku")), "stock": sum(stocks) if stocks else None,
                    "price_min": min(prices, default=0), "price_max": max(prices, default=0), "code": code, "in_catalogue": code in codes})
    return out


def variant_rows(product: dict, color_maps: dict, known: set[tuple[str, str, str]], mapping: dict[str, str] | None = None) -> list[dict]:
    """Colour and size of every SKU, spelled the way the sales import reads an order's variation."""
    code, out = (mapping or {}).get(str(product.get("id", "")), "") or _code(product), []
    for s in product.get("skus") or []:
        attrs = {sales.compact_key(a.get("name")): a.get("value_name") or "" for a in s.get("sales_attributes") or []}
        color = attrs.get("mausac") or attrs.get("color") or ""
        size = attrs.get("kichco") or attrs.get("kichthuoc") or attrs.get("size") or ""
        if size:
            color, size = sales.classify_variation(code, f"{color}, {size}", color_maps)
        out.append({"code": code, "color": color, "size": size, "seller_sku": s.get("seller_sku") or "", "price": _price(s),
                    "stock": _stock(s), "in_catalogue": (code, sales.compact_key(color), size) in known})
    return out


FEE_LABELS = {
    "platform_commission_amount": "Hoa hồng sàn", "transaction_fee_amount": "Phí giao dịch", "vn_fix_infrastructure_fee": "Phí hạ tầng",
    "affiliate_commission_amount": "Hoa hồng liên kết", "affiliate_ads_commission_amount": "Hoa hồng quảng cáo liên kết",
    "affiliate_partner_commission_amount": "Hoa hồng đối tác", "tap_shop_ads_commission": "Hoa hồng quảng cáo đối tác",
    "flash_sales_service_fee_amount": "Dịch vụ Flash Sale", "gmv_max_coupon_fee": "Voucher GMV Max",
    "sfp_service_fee_amount": "Phí dịch vụ miễn phí vận chuyển",
    "shipping_fee_guarantee_service_fee": "Phí dịch vụ bảo đảm vận chuyển",
    "failed_delivery_shipping_fee": "Phí giao hàng thất bại",
    "buyer_fault_return_shipping_fee": "Phí trả hàng do lỗi người mua",
    "affiliate_commission_deposit": "Tạm giữ hoa hồng liên kết",
    "affiliate_commission_release": "Hoàn tạm giữ hoa hồng liên kết",
    "refund_administration_fee_amount": "Phí quản lý hoàn tiền",
    "tsp_commission_amount": "Hoa hồng đối tác dịch vụ TSP",
    "external_affiliate_marketing_fee_amount": "Phí tiếp thị liên kết bên ngoài",
    "gmv_max_ad_fee_amount": "Quảng cáo GMV Max",
    "cps_shop_ads_commission_tax_amount": "Thuế quảng cáo GMV Max",
    "vat_amount": "Thuế GTGT", "pit_amount": "Thuế TNCN", "voucher_xtra_service_fee_amount": "Phí dịch vụ Voucher Xtra",
}
SHIPPING_LABELS = {
    "actual_shipping_fee_amount": "Phí vận chuyển thực tế",
    "shipping_fee_discount_amount": "Chiết khấu vận chuyển của sàn",
    "customer_paid_shipping_fee_amount": "Khách trả phí vận chuyển",
    "return_shipping_fee_amount": "Phí vận chuyển trả hàng",
    "return_shipping_label_fee_amount": "Phí nhãn vận chuyển hàng trả",
    "failed_delivery_subsidy_amount": "Trợ cấp giao hàng thất bại",
    "logistics_service_fee": "Phí vận hành logistic",
    "free_return_subsidy_amount": "Trợ cấp trả hàng miễn phí",
    "shipping_fee_guarantee_reimbursement": "Bồi hoàn bảo đảm vận chuyển",
    "replacement_shipping_fee_amount": "Phí vận chuyển hàng thay thế",
    "exchange_shipping_fee_amount": "Phí vận chuyển đổi hàng",
    "shipping_insurance_fee_amount": "Bảo hiểm vận chuyển",
    "return_shipping_fee_paid_buyer_amount": "Phí trả hàng do người mua trả",
}
ADJUSTMENT_LABELS = {
    "CHARGE_BACK": "Truy thu do tranh chấp thanh toán",
    "DEDUCTIONS_INCURRED_BY_SELLER": "Bồi thường do khách không hài lòng",
    "PLATFORM_PENALTY": "Phạt vi phạm chính sách",
    "REBATE": "Hoàn phí giới thiệu",
    "COFUNDED_CREATOR_REWARDS": "Đồng tài trợ thưởng nhà sáng tạo",
    "FBT_WAREHOUSE_SERVICE_FEE": "Phí dịch vụ kho FBT",
    "SAMPLE_SHIPPING_FEE": "Phí vận chuyển hàng mẫu",
    "SELLER_MISSION_REWARD": "Thưởng nhiệm vụ nhà bán hàng",
    "STAMP_DUTY": "Thuế tem",
    "LOGISTICS_REIMBURSEMENT": "Bồi thường vận chuyển và kho vận",
    "CUSTOMER_SERVICE_COMPENSATION": "Bồi thường dịch vụ khách hàng",
    "SHIPPING_FEE_COMPENSATION": "Bồi thường phí vận chuyển",
    "SHIPPING_FEE_ADJUSTMENT": "Điều chỉnh phí vận chuyển",
    "SHIPPING_FEE_REBATE": "Hoàn phí vận chuyển",
    "PLATFORM_COMMISSION_ADJUSTMENT": "Điều chỉnh hoa hồng sàn",
    "PLATFORM_COMMISSION_COMPENSATION": "Bồi hoàn hoa hồng sàn",
    "PROMOTION_ADJUSTMENT": "Điều chỉnh khuyến mãi",
    "PLATFORM_COMPENSATION": "Bồi thường từ sàn",
    "PLATFORM_REIMBURSEMENT": "Hoàn trả từ sàn",
    "OTHER_ADJUSTMENT": "Điều chỉnh khác",
}


def _amounts(row: dict) -> dict:
    return {"revenue": _num(row.get("revenue_amount")), "shipping": _num(row.get("shipping_cost_amount")),
            "adjustment": _num(row.get("adjustment_amount")), "settlement": _num(row.get("settlement_amount"))}


def statement_rows(data: dict) -> list[dict]:
    return [{"id": str(s.get("id", "")), "date": _day(s.get("statement_time")), "fee": _num(s.get("fee_amount")),
             "status": s.get("payment_status") or "", **_amounts(s)} for s in data.get("statements") or []]


def transaction_rows(data: dict) -> list[dict]:
    out = []
    for t in data.get("transactions") or []:
        fees = []
        breakdown = t.get("fee_tax_breakdown") or {}
        for section in ("fee", "tax"):
            for k, v in (breakdown.get(section) or {}).items():
                # Reference amounts before withholding explain the commission, not another charge.
                if k.endswith("_before_pit") or isinstance(v, (dict, list)) or v in (None, ""):
                    continue
                amount = _vnd(v)
                if amount:
                    name = FEE_LABELS.get(k, k if tiktok_costs.is_advance(k) else "Phí chưa xác định · " + k)
                    fees.append({"name": name, "amount": amount})
        shipping = t.get("shipping_cost_breakdown") or {}
        parts = {name: _vnd(shipping[k]) for k, name in SHIPPING_LABELS.items() if shipping.get(k) not in (None, "")}
        for k, v in shipping.items():
            if k in SHIPPING_LABELS or k == "supplementary_component" or isinstance(v, (dict, list)) or v in (None, ""):
                continue
            if amount := _vnd(v):
                parts["Vận chuyển chưa xác định · " + k] = amount
        # The refund is included in customer-paid shipping. Split only when its sign and parent are known.
        refund = (shipping.get("supplementary_component") or {}).get("refunded_customer_shipping_fee_amount")
        if refund not in (None, "") and _vnd(refund) and "Khách trả phí vận chuyển" in parts:
            credit = -abs(_vnd(refund))
            parts["Khách trả phí vận chuyển"] -= credit
            parts["Hoàn phí vận chuyển cho khách"] = credit
        kind = t.get("type") or ""
        out.append({"type": kind, "transactionId": str(t.get("id") or t.get("adjustment_id") or ""),
                    "order_id": str(t.get("order_id") or t.get("adjustment_order_id") or ""),
                    "date": _day(t.get("order_create_time")), "shippingParts": parts,
                    "adjustmentLabel": ADJUSTMENT_LABELS.get(kind),
                    "fee": _num(t.get("fee_tax_amount")), "fees": fees,
                    "seller_discount": _num((t.get("revenue_breakdown") or {}).get("seller_discount_amount")), **_amounts(t)})
    return out


def operating_transactions(data):
    """Reconcile the original statement and report only amounts attributable to operations."""
    rows = transaction_rows(data)
    source_total = sum(row["settlement"] for row in rows)
    result = []
    for row in rows:
        if tiktok_costs.is_advance(row["type"]):
            continue
        kept, ads = [], {}
        removed = 0
        for part in row["fees"]:
            name, amount = part["name"], part["amount"]
            if tiktok_costs.is_advance(name):
                removed += amount
            elif row["type"] == "ORDER" and name in ("Quảng cáo GMV Max", "Thuế quảng cáo GMV Max"):
                ads[name] = ads.get(name, 0) + amount
            else:
                kept.append(part)
        # Reclassify embedded ADS without changing the order settlement.
        result.append({**row, "fees": kept, "adsParts": ads, "fee": row["fee"] - removed - sum(ads.values()),
                       "settlement": row["settlement"] - removed})
    return result, source_total


def read_each(shops: list[dict], read) -> list[dict]:
    """``read`` for every shop; one shop that lost its authorisation says so and the others are still shown."""
    out = []
    for shop in shops:
        row = {"id": shop["shop_id"], "name": shop["name"], "region": shop["region"], "error": ""}
        try:
            row.update(read(shop["shop_id"]))
        except TikTodayError as e:
            row["error"] = str(e)
        out.append(row)
    return out


def shop_statements(shops: list[dict]) -> dict:
    with connect() as client:
        def read(shop_id: str) -> dict:
            data = client.statements(shop_id)
            waiting = client.unsettled(shop_id)
            return {"complete": not data.get("next_page_token"), "statements": statement_rows(data),
                    "unsettled": {"count": int(waiting.get("total_count") or 0), "revenue": _num(waiting.get("sum_est_revenue_amount")),
                                  "fee": _num(waiting.get("sum_est_fee_amount")),
                                  "settlement": _num(waiting.get("sum_est_settlement_amount"))}}
        return {"shops": read_each(shops, read), "quota_left": client.quota_left}


def shop_transactions(shop_id: str, statement_id: str) -> dict:
    with connect() as client:
        data = client.statement_transactions(shop_id, statement_id)
        return {"transactions": transaction_rows(data),
                "complete": not data.get("next_page_token"), "quota_left": client.quota_left}
