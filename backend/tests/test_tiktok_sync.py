"""No shop credentials or customer data. All API responses use MockTransport."""
from contextlib import nullcontext
from datetime import datetime

import pytest
from sqlalchemy import select

from app.models_tiktok import TikTokOrder, TikTokOrderItem, TikTokPending, TikTokSyncDay
from app.services import tiktoday as tt
from tests.test_tiktoday import client as mock_client, ok, own_shop

URL = "/api/pnl/tiktok/sync"
DAY = "2025-02-01"
NEXT = "2025-02-02"
TIME = int(datetime.fromisoformat(DAY).replace(tzinfo=tt.VN_TZ).timestamp())


def read(client, auth, first=DAY, last=DAY, method="post"):
    return getattr(client, method)(URL, headers=auth, params={"date_from": first, "date_to": last})


def estimate(oid="1", **kw):
    return {"id": "p" + oid, "type": "ORDER", "currency": "VND", "order_id": oid, "order_create_time": TIME,
            "est_settlement_amount": "81", "est_revenue_amount": "100", **kw}


def transaction(**kw):
    return {"id": "tx", "order_id": "1", "type": "ORDER", "currency": "VND", "revenue_amount": "99",
            "settlement_amount": "79", "fee_tax_amount": "-20",
            "fee_tax_breakdown": {"fee": {"transaction_fee_amount": "-20"}}, **kw}


def transport(monkeypatch, state):
    def handler(req):
        shop = req.url.path.split("/")[4]
        if req.url.path.endswith("/orders/search"):
            return ok({"orders": state.get("orders", [{"id": "1", "create_time": TIME, "status": "DELIVERED",
                                                       "buyer_message": "secret-buyer"}])})
        if req.url.path.endswith("/unsettled"):
            assert "search_time_ge" in req.url.params and "search_time_lt" in req.url.params
            return ok({"transactions": state.get("pending", [])})
        if req.url.path.endswith("/statements"):
            params = req.url.params
            if not int(params["statement_time_ge"]) <= state.get("at", TIME) < int(params["statement_time_lt"]):
                return ok({"statements": []})
            return ok({"statements": [{"id": "33", "currency": "VND", "statement_time": state.get("at", TIME),
                                       "settlement_amount": "13" if shop == state.get("bad") else state.get("amount", "79")}]
                       if "lines" in state else []})
        assert req.url.path.endswith("/33/transactions")
        return ok({"transactions": state["lines"]})
    monkeypatch.setattr(tt, "connect", lambda: nullcontext(mock_client(handler)))


def test_repeat_overlap_late_settlement_and_privacy(client, auth, db_session, monkeypatch):
    own_shop(db_session, auth, "7")
    state = {"pending": [estimate()]}
    transport(monkeypatch, state)
    for _ in range(2):
        data = read(client, auth).json()
        assert data["total"]["estimate"] == 81
        assert data["total"]["orders"] == 1
    with db_session() as db:
        saved = {t: db.execute(select(t.__table__)).all() for t in
                 (TikTokOrder, TikTokOrderItem, TikTokPending, TikTokSyncDay)}
        # Syncing twice replaces the day: one order, one estimate, and one mark for orders and one for statements.
        assert [len(saved[t]) for t in (TikTokOrder, TikTokPending, TikTokSyncDay)] == [1, 1, 2]
        assert "secret-buyer" not in str(saved)
    assert read(client, auth, DAY, NEXT, "get").json()["total"] is None
    state.update(orders=[], pending=[], lines=[transaction()], at=TIME + 86400)
    second = read(client, auth, NEXT, NEXT).json()["total"]
    assert second["orders"] == 0 and second["net"] == 79 and second["revenue"] == 99
    first = read(client, auth, method="get").json()["total"]
    assert first["estimate"] == first["net"] == 0
    assert first["orderSettlement"] == 79 and first["orderRevenue"] == 99 and first["replaced"] == 1
    state.pop("orders")
    data = read(client, auth, DAY, NEXT).json()
    assert data["total"]["orders"] == 1 and data["total"]["net"] == 79
    assert data["total"]["orderSettlement"] == 79 and data["total"]["pendingOrders"] == 0


def test_multishop_atomic_and_signed_adjustments(client, auth, db_session, monkeypatch, make_user):
    for shop in ("7", "8"):
        own_shop(db_session, auth, shop)
    state = {"lines": [transaction(), transaction(id="adv", type="EARLY_SETTLEMENT_DISBURSEMENT",
                                                  settlement_amount="500"),
                       transaction(id="adj", type="PLATFORM_PENALTY", settlement_amount="-10")], "amount": "569"}
    transport(monkeypatch, state)
    assert read(client, make_user("kho@example.com", "warehouse")).status_code == 403
    data = read(client, auth).json()
    assert data["total"]["orders"] == 2
    assert data["total"]["net"] == 138 and data["total"]["source"] == 1138
    state.update(lines=[transaction()], amount="79", bad="8")
    assert read(client, auth).status_code == 422
    assert read(client, auth, method="get").json()["total"] == data["total"]


@pytest.mark.parametrize("override", [{"currency": "USD"}, {"est_revenue_amount": None},
                                      {"est_settlement_amount": "1.5"}, {"order_create_time": TIME - 1}])
def test_invalid_amount_or_day_cannot_replace_history(client, auth, db_session, monkeypatch, override):
    own_shop(db_session, auth, "7")
    transport(monkeypatch, {"pending": [estimate(**override)]})
    assert read(client, auth).status_code == 422
    assert read(client, auth, method="get").json()["total"] is None


def test_paging_reconciles_estimates_and_rejects_duplicate():
    def pages(req):
        more = "page_token" in req.url.params
        return ok({"transactions": [estimate("2" if more else "1")], "total_count": 2,
                   "sum_est_settlement_amount": "162", "next_page_token": "" if more else "abc"})
    assert len(mock_client(pages).unsettled_period("7", 1, 2)) == 2
    for data in [{"transactions": [estimate()], "sum_est_settlement_amount": 5},
                 {"transactions": [estimate()], "sum_est_revenue_amount": 999},
                 {"transactions": [estimate(), estimate()]}, {"transactions": [], "total_count": 1}]:
        with pytest.raises(tt.TikTodayError):
            mock_client(lambda req: ok(data)).unsettled_period("7", 1, 2)


def test_first_sync_follows_late_statement_and_rejects_missing_history(client, auth, db_session, monkeypatch):
    own_shop(db_session, auth, "7")
    state = {"lines": [transaction()], "at": TIME + 86400}
    transport(monkeypatch, state)
    first = read(client, auth).json()["total"]
    assert first["net"] == 0 and first["orderSettlement"] == 79 and first["unmatched"] == 0
    view = client.get(URL, headers=auth, params={"date_from": DAY, "date_to": DAY, "detail": True}).json()
    assert view["details"] == [{"shop": "7", "id": "1", "status": "DELIVERED", "state": "settled",
                                "revenue": 99, "net": 79, "bills": [NEXT + " · 33"]}]
    state.update(orders=[])
    assert read(client, auth, NEXT, NEXT).json()["total"]["net"] == 79
    del state["lines"]
    assert read(client, auth, NEXT, NEXT).status_code == 409
    assert read(client, auth, DAY, DAY, "get").json()["total"] == first
    assert read(client, auth).status_code == 409


def test_cancelled_unpaid_and_refunds_are_not_new_sales(client, auth, db_session, monkeypatch):
    own_shop(db_session, auth, "7")
    orders = [{"id": str(i), "create_time": TIME, "status": status}
              for i, status in enumerate(["CANCELLED", "COMPLETED", "UNPAID"])]
    credit = transaction(id="credit", revenue_amount="-30", settlement_amount="-30", fee_tax_amount="0",
                         fee_tax_breakdown={})
    transport(monkeypatch, {"orders": orders, "lines": [transaction(), credit], "amount": "49"})
    data = read(client, auth).json()["total"]
    assert data["orders"] == 3 and data["cancelled"] == 1 and data["excluded"] == 2
    assert data["settledOrders"] == 1 and data["orderRevenue"] == 69 and data["orderSettlement"] == 49


def test_busy_workspace_and_unlinked_shop_do_not_call_api(client, auth, db_session):
    from sqlalchemy import text

    own_shop(db_session, auth, "7", linked=False)
    with db_session() as db:
        db.execute(text("SELECT pg_advisory_xact_lock(hashtextextended(:key, 0))"),
                   {"key": "finance.tiktok.sync:" + auth["X-Workspace-Id"]})
        assert read(client, auth).status_code == 409
    assert read(client, auth).status_code == 422
    assert read(client, auth, DAY, "2025-04-01").status_code == 422


def test_zero_sales_day_different_from_missing(client, auth, db_session, monkeypatch):
    own_shop(db_session, auth, "7")
    transport(monkeypatch, {"orders": []})
    assert read(client, auth, method="get").json()["total"] is None
    empty = read(client, auth).json()
    assert empty["missing"] == [] and empty["total"]["orders"] == 0
