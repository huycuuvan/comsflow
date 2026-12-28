"""Cross-screen checks using only synthetic local data and a mock TikToday transport."""
from contextlib import nullcontext

import httpx
import pytest

from app.services import tiktoday
from tests.test_api import HEAD, do_import, xlsx


def test_ads_coverage_profit_and_thresholds(client, auth):
    def get(path, **params):
        response = client.get("/api/" + path, params={**period, **params}, headers=auth)
        assert response.status_code == 200, response.text
        return response.json()

    start, end = "2025-01-01", "2025-01-02"
    period = dict(date_from=start, date_to=end)
    assert client.put("/api/settings/tiktok", headers=auth, json={
        "taxPolicyScope": "all", "feeVatMode": "excluded", "taxTreatment": "reserve",
        "returnRate": 10, "adsVat": 10, "opsRate": 2}).is_success
    assert client.put("/api/costs/unit", headers=auth, json={"key": "MIU88", "cost": 30000}).is_success
    sheet = [HEAD] + [["Đơn hàng", day + " 10:00", str(i + 9001), 80000, 1, "Áo MIU88",
                       "Đen M", 100000, 100000, 0, -2000] for i, day in enumerate((start, end))]
    _, commit = do_import(client, auth, xlsx(sheet))
    assert commit().is_success

    def add_video(day, spend):
        file = xlsx([["Tên chiến dịch", "Chi phí", "Trạng thái"], ["GMV Max MIU88", spend, "Đang chạy"]])
        _, save = do_import(client, auth, file, kind="tiktok_ads_video", name=day + ".xlsx", period_start=day, period_end=day)
        assert save().is_success

    for missing in ([start, end], [end]):
        quick = get("pnl/tiktok", automatic_only=True)
        assert quick["quality"]["missing_ads_days"] == missing
        assert quick["quality"]["ads_missing"] and not quick["quality"]["ready"]
        assert quick["productAnalysis"]["products"][0]["profit"] is None
        assert get("pnl/tiktok/costs")["totals"]["profit"] is None
        overview = get("pnl/overview", channels="tiktok")
        assert quick["total"]["profitAfter"] is None
        assert overview["total"]["profit"] is None and overview["channels"][0]["ads"] is None
        assert not overview["all_ready"] and overview["channels"][0]["ads_incomplete"]
        rules = get("settings/finance/alerts")
        assert all(r["value"] is None for r in rules["results"] if r["channel"] == "tiktok" and r["metric"] in ("ads", "margin"))
        assert not any(a["code"] in ("threshold-ads", "threshold-margin") for a in get("alerts"))
        add_video(missing[0], 40000 if len(missing) == 2 else 10000)

    quick = get("pnl/tiktok", automatic_only=True)
    assert not quick["quality"]["ads_missing"]
    total = get("pnl/tiktok/costs")["totals"]
    summary = get("pnl/overview", channels="tiktok")["channels"][0]
    assert total["platform"] == summary["fees"] == 36000
    assert total["net"] == summary["net"] == 180000
    assert total["tax"] == quick["total"]["taxDeduction"] == 20
    assert total["ads"] == 55000
    assert total["profit"] == summary["profit"] == 144000 - 54000 - 55000 - 3600 - 20
    assert sum(p["profit"] for p in quick["productAnalysis"]["products"]) == total["profit"]
    assert sum(p["profit"] for p in quick["productAnalysis"]["trend"]) == total["profit"]
    assert any(a["code"] == "threshold-ads" for a in get("alerts"))
    rules = get("settings/finance/alerts")["rules"]
    assert client.put("/api/settings/finance/alerts", headers=auth, json={
        "expected": rules, "rules": {"ads": {**rules["ads"], "enabled": False}}}).is_success
    assert not any(a["code"] == "threshold-ads" for a in get("alerts"))


def test_quick_and_costs_follow_statement_and_transaction_pages(monkeypatch):
    def handler(req):
        second = req.url.params.get("page_token") == "next"
        assert req.url.params["page_size"] == "100"
        data = {"total_count": 101}
        if not second:
            data["next_page_token"] = "next"
        ids = range(101, 102) if second else range(1, 101)
        rows = [{"id": str(i), "settlement_amount": "800"} for i in ids]
        if req.url.path.endswith("/statements"):
            data["statements"] = rows
        else:
            data["total_settlement_amount"] = "80800"
            data["transactions"] = [dict(row, type="ORDER", revenue_amount="1000", fee_tax_amount="-200",
                                         order_id=row["id"]) for row in rows]
        return httpx.Response(200, json={"code": "OK", "data": data})

    with httpx.Client(transport=httpx.MockTransport(handler)) as http:
        client = tiktoday.Client("fake", "https://example.invalid", http)
        monkeypatch.setattr(tiktoday, "connect", lambda: nullcontext(client))
        assert len(client.statements("7")["statements"]) == 101
        quick = tiktoday.shop_transactions("7", "1")
        assert quick["complete"] and len(quick["transactions"]) == 101
        assert sum(r["settlement"] for r in quick["transactions"]) == 80800


@pytest.mark.parametrize("second", [
    {"total_count": 3}, {"total_settlement_amount": 700}, {"next_page_token": "next"},
    {"transactions": [{"id": "1", "settlement_amount": "400"}]},
])
def test_inconsistent_pages_are_rejected(second):
    def handler(req):
        data = {"total_count": 2, "total_settlement_amount": "800",
                "transactions": [{"id": "1", "settlement_amount": "400"}], "next_page_token": "next"}
        if "page_token" in req.url.params:
            data = {"transactions": [{"id": "2", "settlement_amount": "400"}], **second}
        return httpx.Response(200, json={"code": "OK", "data": data})

    with httpx.Client(transport=httpx.MockTransport(handler)) as http:
        with pytest.raises(tiktoday.TikTodayError):
            tiktoday.Client("fake", "https://example.invalid", http).statement_transactions("7", "1")
