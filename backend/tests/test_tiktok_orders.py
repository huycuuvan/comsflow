from datetime import date

from app.engines.tiktok_orders import analyze, status
from app.engines.tiktok_product import analyze as contribution
from tests.test_api import HEAD, do_import, xlsx
from tests.test_tiktok_product import line, sample


def test_thresholds_are_inclusive():
    assert [status(q, 10) for q in (13, 11, 10, 9, 7, 0)] == ["surge", "up", "steady", "down", "drop", "stopped"]
    assert status(1, 0) == "new"
    assert status(0, 0) == "pending"


def test_shared_order_history_and_missing_days():
    report, allocation = sample()
    report["daily"][0].update(shirts=3, gmv=400)
    rows = [line("A", "1"), line("B", "1"), line("B", "2"), line("B", "")]
    report["productAnalysis"] = contribution(rows, report, allocation)
    history = {"dates": [{"date": "2026-11-30"}], "detail": [line("C", "3", day="2026-11-30")]}
    day, after = date(2026, 12, 1), date(2026, 12, 2)
    data = analyze(report, history, day, day, after)
    assert data["daily"][0]["orders"] == 2 and data["daily"][0]["qty"] == 4
    assert data["missingIds"] == 1
    assert {p["code"]: p["status"] for p in data["products"]} == {"A": "new", "B": "new", "C": "stopped"}
    for end, today in [(day, day), (after, date(2026, 12, 3))]:
        data = analyze(report, history, day, end, today)
        assert not data["comparable"]
        assert all(p["status"] == "pending" and p["growth"] is None for p in data["products"])
    assert data["daily"][-1]["qty"] is None


def test_missing_quantity_and_partial_ads_are_not_confirmed():
    report, allocation = sample()
    report["daily"][0].update(shirts=1, gmv=400)
    report["productAnalysis"] = contribution([line("A", "1", 400)], report, allocation)
    prior = dict(line("A", "2", day="2026-11-30"), lineQty=0)
    history = {"dates": [{"date": "2026-11-30"}], "detail": [prior]}
    day, after = date(2026, 12, 1), date(2026, 12, 2)
    data = analyze(report, history, day, day, after)
    assert data["missingQtyCodes"] == 1
    assert data["products"][0]["status"] == "pending"
    assert data["products"][0]["profit"] is None
    report["ads"] = {"covered_days": ["2026-12-01"]}
    assert analyze(report, history, day, day, after)["products"][0]["profit"] == 104


def test_order_report_api(client, auth):
    url = "/api/pnl/tiktok/orders"
    params = {"date_from": "2024-10-02", "date_to": "2024-10-02"}
    assert client.get(url, params=params).status_code in (401, 403)
    client.put("/api/costs/unit", headers=auth, json={"key": "MIU88", "cost": 32400})
    rows = [HEAD]
    for i, day in enumerate(("2024-09-10", "2024-10-01", "2024-10-02")):
        for j, variant in enumerate(("Đen M", "Trắng M")):
            rows.append(["Đơn hàng", f"{day} 10:00", str(9000 + 2 * i + j), 80000, 1, "Áo MIU88",
                         variant, 100000, 100000, 0, -2000])
    _, commit = do_import(client, auth, xlsx(rows))
    assert commit().status_code == 200
    data = client.get(url, headers=auth, params=params).json()
    assert data["covered"] == data["previousCovered"] == 1
    assert data["daily"][0]["orders"] == 2
    product, = data["products"]
    assert product["qty"] == product["previous"] == 2
    assert product["growth"] == 0 and product["status"] == "steady"
    assert product["byDay"]["2024-09-10"] == 2
    assert product["sizes"] == {"M": 2} and sum(product["colors"].values()) == 2
    assert product["profit"] is None
    assert len(product["lines"]) == 2
    assert client.get(url, headers=auth, params={**params, "date_to": "2024-09-01"}).status_code == 422
