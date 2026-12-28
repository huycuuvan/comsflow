"""The existing quick report must read exactly one source and never turn missing costs into profit."""
import uuid

from app.models import FactRow
from tests.test_tiktok_sync import DAY, NEXT, TIME, estimate, own_shop, read, transaction, transport


def quick(client, auth, start=DAY, end=DAY):
    response = client.get("/api/pnl/tiktok", headers=auth,
                          params={"date_from": start, "date_to": end, "automatic_only": True})
    assert response.is_success, response.text
    return response.json()


def order(oid):
    return {"id": oid, "create_time": TIME, "status": "DELIVERED",
            "line_items": [{"id": oid, "product_name": "Áo MIU88", "sku_name": "Đen M", "quantity": 1}]}


def costs(client, auth, db_session):
    assert client.put("/api/costs/unit", headers=auth, json={"key": "MIU88", "cost": 30}).is_success
    with db_session() as db:
        for kind in ("campaignRows", "tiktokLiveRows"):
            db.add(FactRow(workspace_id=uuid.UUID(auth["X-Workspace-Id"]), channel="tiktok", kind=kind, key="ads",
                           payload={"periodStart": DAY, "periodEnd": DAY, "spend": 5}))
        db.commit()


def test_dashboard_sync_supersedes_period_files_and_keeps_totals(client, auth, db_session, monkeypatch):
    own_shop(db_session, auth, "7")
    assert "api" not in quick(client, auth)
    state = {"lines": [transaction()], "orders": [order("1")]}
    transport(monkeypatch, state)
    assert read(client, auth).is_success
    before = quick(client, auth)
    assert before["productAnalysis"]["trend"] == [{"date": DAY, "orders": 1, "revenue": 99, "profit": None}]
    assert before["total"]["profitAfter"] is None
    costs(client, auth, db_session)
    with db_session() as db:
        from datetime import date
        db.add(FactRow(workspace_id=uuid.UUID(auth["X-Workspace-Id"]), channel="tiktok", kind="tiktokRows",
                       key="old", row_date=date.fromisoformat(DAY), payload={"old": 100000000}))
        db.commit()
    assert read(client, auth).is_success
    data = quick(client, auth)
    assert data["api"]["settled"] == 99 and data["api"]["reserve"] == 0
    assert data["productAnalysis"]["trend"] == [{"date": DAY, "orders": 1, "revenue": 99, "profit": 39}]
    product, = data["productAnalysis"]["products"]
    assert product["code"] == "MIU88" and product["profit"] == 39
    assert data["feeLedger"][0]["fees"]["Phí giao dịch"] == -20
    assert quick(client, auth, DAY, NEXT)["daily"] == []


def test_dashboard_only_reserves_on_pending_sales(client, auth, db_session, monkeypatch):
    own_shop(db_session, auth, "7")
    costs(client, auth, db_session)
    transport(monkeypatch, {"orders": [order("1"), order("2"), {**order("3"), "status": "CANCELLED"}],
                            "lines": [transaction()], "pending": [estimate("2", est_fee_tax_amount="-19",
                            fee_tax_breakdown={"fee": {"platform_commission_amount": "-19"}})]})
    assert read(client, auth).is_success
    data = quick(client, auth)
    assert data["api"]["reserve"] == -5
    assert data["total"]["gmvAfter"] == 194 and data["total"]["orders"] == 2
    assert data["productAnalysis"]["trend"][0]["revenue"] == 194


def test_dashboard_never_shows_profit_from_unknown_fee(client, auth, db_session, monkeypatch):
    own_shop(db_session, auth, "7")
    costs(client, auth, db_session)
    transport(monkeypatch, {"orders": [order("1")], "lines": [transaction(fee_tax_breakdown={})]})
    assert read(client, auth).is_success
    data = quick(client, auth)
    assert data["total"]["profitAfter"] is None
    assert data["productAnalysis"]["products"][0]["profit"] is None
    assert data["productAnalysis"]["trend"][0]["profit"] is None


def test_campaign_ads_not_double_charged_and_alerts_use_current_totals(client, auth, db_session, monkeypatch):
    own_shop(db_session, auth, "7")
    costs(client, auth, db_session)
    tx = transaction(fee_tax_breakdown={"fee": {"gmv_max_ad_fee_amount": "-5", "transaction_fee_amount": "-15"}})
    transport(monkeypatch, {"lines": [tx], "orders": [order("1")]})
    assert read(client, auth).is_success
    data = quick(client, auth)
    assert data["total"]["profitAfter"] == 99 - 15 - 30 - 10
    assert data["api"]["alerts"] == []
    assert client.put("/api/costs/unit", headers=auth, json={"key": "MIU88", "cost": 70}).is_success
    data = quick(client, auth)
    assert {"threshold-margin", "threshold-cogs"} <= {n["code"] for n in data["api"]["alerts"]}


def test_two_items_do_not_duplicate_orders_or_settlement(client, auth, db_session, monkeypatch):
    own_shop(db_session, auth, "7")
    costs(client, auth, db_session)
    assert client.put("/api/costs/unit", headers=auth, json={"key": "MIU89", "cost": 20}).is_success
    first = order("1")
    first["line_items"][0]["sale_price"] = "59"
    first["line_items"].append({"id": "2", "product_name": "Áo MIU89", "sku_name": "S", "sale_price": "40"})
    transport(monkeypatch, {"orders": [first], "lines": [transaction()]})
    assert read(client, auth).is_success
    data = quick(client, auth)
    assert data["total"]["orders"] == 1
    products = data["productAnalysis"]["products"]
    assert len(products) == 2 and sum(item["orderShare"] for item in products) == 1
    assert sum(item["profit"] for item in products) == data["total"]["profitAfter"] == 19
    first["line_items"][0]["sale_price"] = "49"
    assert read(client, auth).is_success
    data = quick(client, auth)
    assert data["total"]["gmvAfter"] == 99 and data["total"]["profitAfter"] is None
