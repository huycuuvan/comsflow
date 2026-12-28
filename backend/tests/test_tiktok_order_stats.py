"""Synthetic, read-only TikToday order statistics."""
import json
from contextlib import nullcontext
from datetime import datetime, timedelta

import pytest

from app.engines import tiktok_orders
from app.engines.variant_cost import make_resolver
from app.services import finance_orders, tiktoday
from tests.test_tiktoday import client as transport, ok, own_shop

DAY = datetime(2025, 1, 2, tzinfo=tiktoday.VN_TZ)
URL = "/api/pnl/tiktok/orders/stats"
DATES = {"date_from": "2025-01-02", "date_to": "2025-01-02"}


def order(oid, status="COMPLETED", **values):
    return {"id": oid, "create_time": int(DAY.timestamp()), "status": status,
            "line_items": [{"id": "a", "product_id": "1", "sku_name": "Cam cháy (phối đen) (Dài Tay), S (<48kg)",
                            "product_name": "Áo MIU68", "quantity": 3}], **values}


def analyze(rows):
    return tiktok_orders.placed_orders([{"id": "7", "start": DATES["date_from"], "orders": rows}], {}, make_resolver({}, {}))


def test_daily_product_units_and_exclusions():
    first = order("1")
    first["line_items"] += [first["line_items"][0],
                            {"id": "b", "product_name": "Áo MIU68", "sku_name": "2 Áo (Cam + Xám) (Cộc Tay), L",
                             "quantity": 3, "return_quantity": 1},
                            {"id": "c", "display_status": "CANCELLED"}]
    data = analyze([first, order("2", "CANCELLED"), order("3", "UNPAID"), order("4", "ON_HOLD"),
                    order("5", "RETURNED"), order("6", "UNKNOWN")])
    assert len(data["orders"]) == len(data["products"]) == 1
    a, b = data["orders"][0]["lines"]
    assert (a["qty"], a["color"], a["style"], a["size"]) == (3, "Cam cháy (phối đen)", "Dài tay", "S")
    assert b["qty"] == 2 and b["combo"] and b["shirts"] == 4 and b["style"] == "Cộc tay"
    assert data["excluded"] == {"partial": 1, "cancelled": 1, "unpaid": 1, "hold": 1, "returned": 1, "unknown": 1}


@pytest.mark.parametrize("name,place,region", [
    ("TP. Hà Nội", "Hà Nội", "Bắc"), ("Da Nang City", "Đà Nẵng", "Trung"),
    ("TP HCM", "Hồ Chí Minh", "Nam"), ("Không có tỉnh", None, None),
])
def test_area_only_no_buyer_data(name, place, region):
    addr = {"full_address": "private", "phone_number": "private", "district_info": [
        {"address_level_name": "Province", "address_name": name},
        {"address_level_name": "District", "address_name": "Hà Nội"}]}
    data = analyze([order("9", recipient_address=addr)])
    assert (data["orders"][0]["province"], data["orders"][0]["region"]) == (place, region)
    assert "private" not in str(data)


def test_read_placed_orders(client, db_session, auth, monkeypatch):
    assert client.get(URL, params=DATES).status_code in (401, 403)
    assert client.get(URL, params=DATES, headers=auth).json()["shops"] == []
    own_shop(db_session, auth, "7", linked=True)
    own_shop(db_session, auth, "8", linked=False)
    own_shop(db_session, auth, "9", linked=True, enabled=False)

    def handler(req):
        assert req.url.path == "/shop/v1/shops/7/orders/search"
        assert json.loads(req.content) == {"create_time_ge": int(DAY.timestamp()) - 86400,
                                           "create_time_lt": int(DAY.timestamp()) + 86400}
        if req.url.params.get("page_token") == "more":
            return ok({"orders": [order("101")], "total_count": 101})
        rows = [order(str(i)) for i in range(100)]
        rows[0]["create_time"] -= 1
        return ok({"orders": rows, "next_page_token": "more", "total_count": 101})

    monkeypatch.setattr(tiktoday, "connect", lambda: nullcontext(transport(handler)))
    data = client.get(URL, headers=auth, params=DATES).json()
    assert len(data["orders"]) == 100 and data["disconnected"] == 1
    assert data["products"][0]["previous"] == 3
    assert all(o["day"] == "2025-01-02" for o in data["orders"])


@pytest.mark.parametrize("page", [{"orders": [], "total_count": 1}, {"orders": [order("1"), order("1")]},
                                  {"orders": [], "next_page_token": "repeat"}])
def test_bad_pages_do_not_publish_totals(page):
    with pytest.raises(tiktoday.TikTodayError):
        list(finance_orders._shop_orders(transport(lambda req: ok(page)), "7", DAY, DAY + timedelta(days=1), None))


def test_same_hour_and_uncertain_bundle():
    before = DAY - timedelta(days=1)
    rows = [order("1", create_time=int(before.timestamp())), order("2", create_time=int(before.timestamp()) + 1200),
            order("3", line_items=[{"sku_name": "2 Áo Combo 3, M", "product_name": "Áo MIU68"}])]
    got = finance_orders._shop_orders(transport(lambda req: ok({"orders": rows})), "7", before,
                                      DAY + timedelta(days=1), int(before.timestamp()) + 600)
    result = analyze(got)
    assert result["products"][0]["previous"] == 3 and result["orders"][0]["lines"][0]["shirts"] is None


def test_live_cutoff_mapping_and_placed_date(client, db_session, auth, monkeypatch):
    class Clock(datetime):
        @classmethod
        def now(cls, tz=None):
            return DAY + timedelta(hours=9)

    own_shop(db_session, auth, "7", linked=True)
    monkeypatch.setattr(finance_orders, "datetime", Clock)
    monkeypatch.setattr(finance_orders.tiktok_shops, "product_codes", lambda db, ws: {"1": "MIU37"})

    def handler(req):
        assert json.loads(req.content)["create_time_lt"] == int(DAY.timestamp()) + 9 * 3600 + 1
        item = {"product_id": "1", "sku_name": "Ghi tây (Dài Tay), M", "sku_image": "https://example.invalid/sku"}
        address = {"district_info": [{"address_level": "L1", "address_name": "Tỉnh Bắc Ninh"}]}
        return ok({"orders": [order("123", line_items=[dict(item, id="1"), dict(item, id="2")],
                                    recipient_address=address)], "total_count": 1})

    monkeypatch.setattr(tiktoday, "connect", lambda: nullcontext(transport(handler)))
    data = client.get(URL, headers=auth, params=DATES).json()
    assert data["today"] and data["compare"]
    assert data["products"][0]["code"] == "MIU37" and data["products"][0]["image"] == "https://example.invalid/sku"
    assert data["orders"][0]["province"] == "Bắc Ninh"
    assert sum(line["qty"] for line in data["orders"][0]["lines"]) == 2
