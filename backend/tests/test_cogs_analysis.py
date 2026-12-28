from base64 import b64decode
from io import BytesIO

from openpyxl import load_workbook

from app.engines import cogs_analysis as cg, tiktok, variant_cost
from app.services import finance_cogs

DAY = "2026-11-10"
PERIOD = "?date_from=" + DAY + "&date_to=" + DAY
lookup = variant_cost.make_resolver(variant_cost.make_cost_map([("MIU25", 50000), ("MIU68", 30000)]), {})


def tt(sku="2 Áo", code="MIU68", revenue=400000):
    return dict(zip(tiktok.REQUIRED_HEADERS, ["Đơn hàng", DAY, 320000, 2, code, sku, revenue, revenue, 0]))


def sp(order="1", code="MIU25", qty=1, returned=0, status="Đã giao"):
    return {"Mã đơn hàng": order, "Ngày đặt hàng": DAY, "Trạng Thái Đơn Hàng": status, "Tên sản phẩm": code,
            "Số lượng": qty, "Số lượng sản phẩm được hoàn trả": returned, "Thành tiền sản phẩm": 100000 * qty}


def test_tiktok_excludes_canceled_and_flags_unknown():
    rows = cg.grouped(cg.tiktok_rows([tt(), tt(revenue=0), tt("S", "MIU99"), tt("2 Áo combo 3")],
                                     lookup, tiktok.default_assumptions(returnRate=.1), DAY, DAY))
    ok, = [r for r in rows if not r["reason"]]
    assert (ok["net"], ok["cost"], ok["qty"]) == (360000, 108000, 2)
    assert sum(x["cost"] is None for x in rows) == 2


def test_shopee_cancel_partial_return_and_mixed_order():
    rows = cg.shopee_rows([sp("a", status="Đã hủy"), sp(qty=3, returned=1), sp(code="MIU68")],
                           lookup, {"returnRate": 10, "returnCostRecovery": 80}, DAY, DAY)
    assert len(rows) == 2 and sum(x["qty"] for x in rows) == 3
    assert sum(x["net"] for x in rows) == 270000
    assert [x["cost"] for x in rows] == [102000, 27600]


def test_retail_uses_saved_prices_and_order_discount():
    item = dict(quantity=2, unit_price=200000, unit_cost=110000, product_code="MIU25")
    order = dict(status="completed", date=DAY, lines=[item, item], shipping_charged=10000,
                 discount_type="percent", discount_value=10)
    row, = cg.grouped(cg.retail_rows([order, dict(order, status="draft"), dict(order, status="cancelled")]))
    assert (row["cost"], row["net"], row["qty"]) == (440000, 730000, 4)


def test_excel_duplicate_formula_blank_invalid_and_alias():
    book = load_workbook(BytesIO(cg.template()))
    for i, (key, price) in enumerate([("MIU25", 100), (" miu25 ", 200), ("B", "=1+1"), ("C", -3),
                                      ("D", 1.5), ("MIU68 đỏ", 11), ("MIU68", 20), ("E", 0), ("F", 400)], 2):
        book.active.cell(i, 1, key)
        book.active.cell(i, 2, price)
    stream = BytesIO()
    book.save(stream)
    changes = cg.validate(cg.read_sheet(stream.getvalue()), [], {"F"})
    assert len(changes) == 9 and all(r["error"] for r in changes[:-1])
    assert changes[-1]["structured"] and not changes[-1]["error"]


def test_excel_preview_commit_atomic_and_stale(client, auth):
    path = "/api/costs/"
    assert client.get(path + "template").status_code in (401, 403)
    assert client.get(path + "analysis" + PERIOD, headers=auth).json()["rows"] == []
    book = load_workbook(BytesIO(b64decode(client.get(path + "template", headers=auth).json()["file"])))
    for i, code in enumerate(["MIU25", "MIU68"], 2):
        book.active.cell(i, 1, code)
        book.active.cell(i, 2, 30000)
    stream = BytesIO()
    book.save(stream)
    url = path + "import/preview" + PERIOD
    assert client.post(url, headers=auth, files={"file": ("test.xlsx", b"bad")}).status_code == 422
    data = client.post(url, headers=auth, files={"file": ("test.xlsx", stream.getvalue())}).json()
    assert client.get(path + "unit", headers=auth).json() == []
    assert len(data["changes"]) == 2
    put = path + "import/commit"
    assert client.post(put, headers=auth, json=data).json()["saved"] == 2
    assert client.post(put, headers=auth, json=data).status_code == 409
    book.active["B2"] = 12345
    stream = BytesIO()
    book.save(stream)
    data = client.post(url, headers=auth, files={"file": ("test.xlsx", stream.getvalue())}).json()
    assert data["changes"][0]["previous"]["cost"] == 30000
    assert client.put(path + "unit", headers=auth, json={"key": "MIU68", "cost": 999}).is_success
    assert client.post(put, headers=auth, json=data).status_code == 409
    assert client.get(path + "unit", headers=auth).json()[0]["cost"] == 30000


def test_individual_preview_does_not_write_and_shows_impact(client, auth, monkeypatch):
    monkeypatch.setattr(finance_cogs, "_market", lambda *args: ([tt()], [sp(code="MIU68")]))
    path = "/api/costs/"
    preview = path + "preview" + PERIOD
    data = client.post(preview, headers=auth, json={"key": "miu68", "cost": 30000}).json()
    assert sum(i["resolved"] for i in data["impact"]) == 2
    assert client.get(path + "unit", headers=auth).json() == []
    assert client.post(path + "import/commit", headers=auth, json=data).json()["saved"] == 1
    change = client.post(preview, headers=auth, json={"key": "MIU68", "cost": 31000}).json()
    assert [i["delta"] for i in change["impact"]] == [-3800, -950]
    assert client.get(path + "unit", headers=auth).json()[0]["cost"] == 30000
    output = client.get(path + "analysis" + PERIOD, headers=auth).json()
    assert sum(r["cost"] for r in output["rows"]) == 142500
