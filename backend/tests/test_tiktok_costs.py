import pytest

from app.engines import tiktok_costs as costs
from app.services import finance_costs, tiktoday
from tests.test_api import do_import, tiktok_file


def test_period_components_are_not_extra_costs():
    payload = {"Tổng doanh thu": 100000, "Số tiền quyết toán ước tính": 82000, "ID đơn hàng liên quan": "1",
               "Phí giao dịch": -3000, "Hoa hồng liên kết": -2000, "Phí vận chuyển của người bán": -10000,
               "Phí vận chuyển thực tế": -25000, "Giảm phí vận chuyển của người bán": 15000}
    rows = costs.period_fees([payload, {**payload, "Tổng doanh thu": 0}], .9)
    result = costs.audit(rows, 16200)
    values = {x["name"]: x["amount"] for x in result["groups"]}
    assert values == {"Vận chuyển": 9000, "Phí giao dịch": 2700, "Hoa hồng liên kết": 1800, "Chênh lệch chưa tách": 2700}
    assert result["median"] is None and not result["shippingHigh"]


def test_shipping_groups_order_lines_and_needs_peers():
    rows = [{"order": str(i), "revenue": 50000, "fees": {costs.SHIPPING: n}}
            for i, n in enumerate([1000, 2000, 3000, 3000, 4000])]
    rows.append(rows[-1])
    result = costs.audit(rows, 17000)
    assert result["median"] == 3000
    assert result["shippingHigh"] == [{"order": "4", "amount": 8000, "revenue": 100000}]


def test_statement_excludes_principal_and_counts_withheld_ads_once():
    raw = [
        {"type": "ORDER", "revenue_amount": "1000", "shipping_cost_amount": "-50", "fee_tax_amount": "-100",
         "fee_tax_breakdown": {"fee": {"transaction_fee_amount": "-60"}}, "settlement_amount": "850"},
        {"type": "EARLY_SETTLEMENT_DISBURSEMENT", "settlement_amount": "495", "fee_tax_amount": "-5"},
        {"type": "EARLY_SETTLEMENT_RECOVERY", "settlement_amount": "-400"},
        {"type": "EARLY_SETTLEMENT_FEE", "settlement_amount": "-10"},
        {"type": "GMV_PAYMENT_FOR_ADS", "settlement_amount": "-80"},
    ]
    result = costs.statement(tiktoday.transaction_rows({"transactions": raw}))
    assert result["platform"] == 165 and result["ads"] == 80
    assert result["net"] == 755 and result["advance"] == 100 and result["settlement"] == 855
    assert sum(group["amount"] for group in result["audit"]["groups"]) == 165
    raw[0]["settlement_amount"] = "900"
    assert costs.statement(tiktoday.transaction_rows({"transactions": raw}))["unknown"]
    assert costs.statement(tiktoday.transaction_rows({"transactions": [{"type": "NEW"}]})) == {"unknown": ["NEW"]}


def test_pagination_follows_token_and_blocks_incomplete_response():
    class Client:
        def _call(self, method, path, params):
            assert params["page_size"] == 100 and params["sort_field"] == "order_create_time"
            if "page_token" not in params:
                return {"transactions": [{"id": 1}], "next_page_token": "opaque"}
            assert params["page_token"] == "opaque"
            return {"transactions": [{"id": 2}], "total_count": 2}

    args = ("/test", "transactions", {"sort_field": "order_create_time"})
    client = Client()
    assert finance_costs._pages(client, *args) == [{"id": 1}, {"id": 2}]
    for data in ({"transactions": [], "next_page_token": "again"}, {"transactions": [], "total_count": 4}, {}):
        client._call = lambda *a, **kw: data
        with pytest.raises(tiktoday.TikTodayError):
            finance_costs._pages(client, *args)


def test_partial_campaign_does_not_invent_attribution():
    rows = [{"periodStart": "2025-01-01", "periodEnd": "2025-01-10", "spend": 3000, "name": "A",
             "gross": 6000, "orders": 2, "code": "A"}]
    part, = costs.campaigns(rows, "2025-01-06", "2025-01-10")
    assert part["spend"] == 1500 and part["gross"] is None and part["orders"] is None
    full, = costs.campaigns(rows, "2025-01-01", "2025-01-10")
    assert full["gross"] == 6000 and full["orders"] == 2


def test_cost_endpoint_uses_finance_access_and_automatic_report(client, auth):
    url = "/api/pnl/tiktok/costs"
    params = {"date_from": "2025-01-01", "date_to": "2025-01-01"}
    assert client.get(url, params=params).status_code in (401, 403)
    assert client.get(url + "/statements/123?shop_id=99", headers=auth).status_code == 404
    assert client.get(url + "/statements", params=params, headers=auth).json() == {"shops": []}
    assert client.get(url, params=params, headers=auth).json()["totals"]["total"] is None
    client.put("/api/costs/unit", headers=auth, json={"key": "MIU88", "cost": 32400})
    _, commit = do_import(client, auth, tiktok_file("2025-01-01"))
    assert commit().status_code == 200
    data = client.get(url, headers=auth, params=params).json()
    base = client.get("/api/pnl/tiktok", headers=auth, params={**params, "automatic_only": True}).json()["total"]
    assert data["totals"]["platform"] == round(base["gmvAfter"] - base["settleAfter"])
    assert data["totals"]["orders"] == 2
    assert data["totals"]["total"] is None and data["products"][0]["profit"] is None
    assert data["previous"] is None and data["totals"]["ads"] is None


def test_statement_read_through_tiktoday_transport(client, db_session, auth, monkeypatch):
    from tests.test_tiktoday import WHEN, client as fake_client, ok, own_shop

    own_shop(db_session, auth, "7")
    calls = []
    expected = "755"

    def handler(request):
        params = request.url.params
        calls.append(request.url.path)
        assert params["page_size"] == "100"
        if request.url.path == "/shop/v1/shops/7/finance/statements":
            assert params["sort_field"] == "statement_time"
            assert int(params["statement_time_ge"]) == WHEN - 23 * 3600 - 1800
            assert int(params["statement_time_lt"]) == WHEN + 1800
            return ok({"statements": [{"id": "31", "statement_time": WHEN, "settlement_amount": expected}]})
        assert request.url.path == "/shop/v1/shops/7/finance/statements/31/transactions"
        assert params["sort_field"] == "order_create_time"
        if "page_token" not in params:
            return ok({"total_count": 2, "next_page_token": "opaque", "total_settlement_amount": expected,
                       "transactions": [{"type": "ORDER", "settlement_amount": "800", "revenue_amount": "1000",
                                         "fee_tax_amount": "-200", "order_id": "99", "buyer_name": "Private",
                                         "fee_tax_breakdown": {"fee": {"transaction_fee_amount": "-200"}}}]})
        assert params["page_token"] == "opaque"
        return ok({"transactions": [{"type": "GMV_PAYMENT_FOR_ADS", "settlement_amount": "-45"}]})

    mock = fake_client(handler)
    monkeypatch.setattr(tiktoday, "Client", lambda *args: mock)
    path = "/api/pnl/tiktok/costs/statements"
    params = {"date_from": "2026-12-23", "date_to": "2026-12-23"}
    listing = client.get(path, headers=auth, params=params).json()
    assert listing["shops"][0]["statements"][0]["settlement"] == 755
    r = client.get(path + "/31?shop_id=7", headers=auth)
    assert r.status_code == 200 and len(calls) == 3 and "Private" not in r.text
    assert r.json()["net"] == 755 and r.json()["ads"] == 45
    assert r.json()["audit"]["groups"][0]["lines"][0]["order"] == "99"
    expected = "999"
    assert client.get(path + "/31?shop_id=7", headers=auth).status_code == 422
    expected = "invalid"
    assert client.get(path + "/31?shop_id=7", headers=auth).status_code == 422
    mock._http.close()
