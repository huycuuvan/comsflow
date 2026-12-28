import csv
from io import StringIO

import pytest

from app.engines import shopee, shopee_analysis as analysis

DAY = "2026-12-26"


def line(key, status="Đã giao", qty=1, back=0, flag="", code="MIU01"):
    return {"Mã đơn hàng": key, "Ngày đặt hàng": DAY + " 09:30", "Trạng Thái Đơn Hàng": status,
            "Tên sản phẩm": code, "Số lượng": qty, "Số lượng sản phẩm được hoàn trả": back,
            "Trạng thái Trả hàng/Hoàn tiền": flag, "Phí cố định": 10,
            "Tổng số tiền Người mua thanh toán": 100 * qty, "Tên Người nhận": "PRIVATE"}


def run(rows, ads=True):
    def cost(*args):
        return {"unit_cost": 20}

    campaigns = [{"periodVerified": True, "periodStart": DAY, "periodEnd": DAY,
                  "fields": {"Tên Dịch vụ Hiển thị": "MIU01", "Chi phí": 30}}] if ads else []
    report = shopee.estimate(rows, campaigns, date_from=DAY, date_to=DAY, resolver=cost, return_rate=0)
    report.update({"from": DAY, "to": DAY})
    result = analysis.analyze(report, rows, campaigns, {"by_channel": {"shopee": 6}, "lines": [], "unmatched": []},
                              cost, {"returnCostRecovery": 100, "returnRate": 0})
    assert "PRIVATE" not in str(result)
    return result


def test_canceled_multi_sku_and_partial_return():
    result = run([line("1", "Đã hủy"), line("1", "Đã hủy", code="MIU03"),
                  line("2", qty=3, back=1, flag="Đã hoàn tiền"), line("2", code="MIU02")])
    t = result["total"]
    assert len(result["orders"]) == 2 and t["orders"] == t["canceledOrders"] == t["returnedOrders"] == 1
    assert t["fees"] == 10 and t["returnedRevenue"] == 100 and t["net"] == 300
    assert t["cogs"] == 60 and t["profit"] == 194
    assert sum(p["profit"] for p in result["products"]) == 194
    assert {p["code"]: p["ads"] for p in result["products"]} == {"MIU01": 30, "MIU02": 0}
    assert result["daily"][0]["canceled"] == 1


def test_full_return_shipping_once():
    order = line("1", "Trả hàng/Hoàn tiền", back=1)
    order[analysis.FEES["shipping"]] = 5
    result = run([order])
    t = result["total"]
    assert t["net"] == t["cogs"] == t["review"] == 0
    assert t["profit"] == -51 and t["shipping"] == 5
    assert result["orders"][0]["refund"] == 100


@pytest.mark.parametrize("status,flag", [("Đã giao", "Đang xử lý"), ("Đã hoàn tiền", "")])
def test_refund_without_quantity_needs_review(status, flag):
    r = run([line("1", status, flag=flag)])
    assert r["total"]["review"] == 1 and r["total"]["returnedRevenue"] == 0
    assert r["total"]["profit"] is None and r["orders"][0]["returns"]
    assert r["products"][0]["profit"] is None


def test_no_ads_or_empty():
    assert run([line("1")], ads=False)["total"]["profit"] is None
    assert not run([])["products"]


def test_auto_detect_import_and_report(client, auth):
    def preview(rows):
        buf = StringIO()
        csv.writer(buf).writerows(rows)
        return client.post("/api/imports/preview", headers=auth, data={"kind": "shopee_auto"},
                           files={"file": ("shop.csv", buf.getvalue().encode("utf-8-sig"), "text/csv")})

    def commit(p):
        return client.post("/api/imports/commit", headers=auth, json={"stage_id": p["stage_id"]})

    assert preview([["a", "b", "c"]]).status_code == 422
    orders = [line("1", "Đã hủy"), line("2", qty=2, back=1), line("3", flag="Hoàn tiền")]
    data = [list(orders[0]), *[list(o.values()) for o in orders]]
    p = preview(data).json()
    assert p["sample"] == [] and p["summary"]["canceled"] == p["summary"]["review"] == p["summary"]["returned"] == 1
    assert commit(p).is_success
    assert preview(data).json()["duplicate_of"]
    ads = [["Khoảng thời gian", "26/12/2026 - 26/12/2026"], ["Tên Dịch vụ Hiển thị", "Chi phí", "Doanh số"]]
    a = preview([*ads, ["MIU01", 20, 500]]).json()
    assert a["summary"] == {"from": DAY, "to": DAY, "spend": 20}
    assert commit(a).is_success
    b = preview([*ads, ["MIU01", 25, 500]]).json()
    assert b["overlaps"] and commit(b).status_code == 409
    resp = client.get("/api/pnl/shopee/analysis", headers=auth, params={"date_from": DAY, "date_to": DAY})
    assert resp.is_success and "PRIVATE" not in resp.text
    r = resp.json()
    assert len(r["orders"]) == 3 and r["total"]["adsBeforeTax"] == 20
    assert r["total"]["returnedRevenue"] == 100 and r["total"]["profit"] is None


def test_main_status_takes_effect_even_with_empty_marker_in_refund_column():
    order = line("1", "Trả hàng / Hoàn tiền", flag="-")
    result = run([order])
    assert result["total"]["review"] == 1 and result["orders"][0]["review"]
    assert result["total"]["profit"] is None


def test_closed_return_status_on_multi_item_order_does_not_refund_other_skus():
    rows = [line("A", qty=2, back=1, flag="Đã hoàn tiền"), line("A", code="MIU02", flag="Đã hoàn tiền"),
            line("B", status="Đã huỷ", qty=5)]
    summary = analysis.preview("shopee_orders", [{"payload": row} for row in rows])
    assert summary == {"orders": 2, "canceled": 1, "returned": 1, "review": 0, "gross": 200, "fees": 10}
    result = run(rows)
    assert result["total"]["profit"] == 114
    assert result["total"]["returnedRevenue"] == 100 and sum(p["qty"] for p in result["products"]) == 2
    assert not result["warnings"]


def test_all_canceled_no_ads_charged_to_canceled_skus():
    result = run([line("1", status="Đã hủy")])
    assert result["total"]["orders"] == 0 and result["total"]["canceledOrders"] == 1
    assert result["total"]["profit"] == -36 and not result["products"]
    assert result["orders"][0]["fees"] == 0 and "net" not in result["orders"][0]
    assert result["daily"][0]["profit"] is None
