"""Background sync: one day at a time, saved as it goes, and the screens read what was saved. No real shop data."""
import json
import uuid
from contextlib import nullcontext
from datetime import date, datetime, timedelta

import pytest
from sqlalchemy import func, select, text

from app.models import FactRow
from app.models_tiktok import TikTokOrder, TikTokSyncTask, TikTokTransaction
from app.services import tiktok_queue, tiktoday as tt
from tests.test_tiktoday import client as mock_client, ok, own_shop

JOB = "/api/pnl/tiktok/sync/job"
SYNC = "/api/pnl/tiktok/sync"
FIRST, SECOND, LATER = "2025-02-01", "2025-02-02", "2025-02-04"


def at(day, hour=9):
    return int((datetime.fromisoformat(day).replace(tzinfo=tt.VN_TZ) + timedelta(hours=hour)).timestamp())


def order(oid, day, status="DELIVERED", **extra):
    return {"id": oid, "create_time": at(day), "status": status, "user_id": "buyer-" + oid[-1],
            "recipient_address": {"name": "Secret Name", "province": "Hà Nội"},
            "line_items": [{"id": "i" + oid, "product_id": "900", "product_name": "Áo MIU88", "sku_name": "Đen M",
                            "quantity": 1, "sale_price": "100"}], **extra}


def paid(tid, oid, amount="80"):
    """A statement transaction as TikTok sends it: no currency field."""
    return {"id": tid, "order_id": oid, "type": "ORDER", "revenue_amount": "100", "settlement_amount": amount,
            "fee_tax_amount": "-20", "fee_tax_breakdown": {"fee": {"transaction_fee_amount": "-20"}},
            "order_create_time": at(FIRST)}


class Shop:
    """Two order days, settled by statements issued on the second day and two days after it."""

    def __init__(self):
        self.orders = [order("101", FIRST), order("102", FIRST, "CANCELLED", cancel_time=at(SECOND)), order("103", SECOND)]
        self.bills = {"31": (SECOND, [paid("t1", "101")]), "32": (LATER, [paid("t3", "103")])}
        self.calls = []
        self.refuse = None
        self.paid = {sid: {} for sid in self.bills}

    def handler(self, req):
        path = req.url.path
        self.calls.append(path)
        if self.refuse:
            return self.refuse()
        if path.endswith("/orders/search"):
            body = json.loads(req.content)
            found = [o for o in self.orders if body["create_time_ge"] <= o["create_time"] < body["create_time_lt"]]
            # TikToday leaves the list out altogether when there is nothing.
            return ok({"orders": found, "total_count": len(found)} if found else {"total_count": 0})
        if path.endswith("/unsettled"):
            return ok({"total_count": 0})
        if path.endswith("/statements"):
            q = req.url.params
            found = [{"id": sid, "currency": "VND", "statement_time": at(day), "payment_status": "PAID",
                      "settlement_amount": str(sum(int(t["settlement_amount"]) for t in lines)),
                      **({"payment_time": at(day, 12), **self.paid[sid]} if self.paid[sid] else {})}
                     for sid, (day, lines) in self.bills.items()
                     if int(q["statement_time_ge"]) <= at(day) < int(q["statement_time_lt"])]
            return ok({"statements": found} if found else {"total_count": 0})
        sid = path.split("/")[-2]
        return ok({"transactions": self.bills[sid][1]})


@pytest.fixture()
def shop(client, auth, db_session, monkeypatch):
    own_shop(db_session, auth, "7")
    fake = Shop()
    monkeypatch.setattr(tt, "connect", lambda: nullcontext(mock_client(fake.handler)))
    monkeypatch.setattr(tiktok_queue, "_throttle", lambda: None)
    return fake


def period(first=FIRST, last=SECOND, **extra):
    return {"date_from": first, "date_to": last, **extra}


def run_job(client, auth, db_session, **params):
    started = client.post(JOB, headers=auth, params=period(**params))
    assert started.is_success, started.text
    tiktok_queue.drain(db_session)
    return client.get(JOB, headers=auth).json()


def report(client, auth, first=FIRST, last=SECOND):
    return client.get(SYNC, headers=auth, params=period(first, last)).json()


def test_job_saves_each_day_and_matches_the_direct_sync(client, auth, db_session, shop):
    job = run_job(client, auth, db_session)
    assert job["status"] == "done" and job["done"] == job["total"] > 0 and not job["errors"]
    queued = report(client, auth)
    assert queued["missing"] == [] and queued["total"]["orders"] == 3 and queued["total"]["cancelled"] == 1
    assert queued["total"]["settledOrders"] == 2 and queued["total"]["orderSettlement"] == 160
    with db_session() as db:
        db.execute(text("TRUNCATE tt_orders, tt_statements, tt_transactions, tt_pending, tt_sync_days CASCADE"))
        db.commit()
    direct = client.post(SYNC, headers=auth, params=period())
    assert direct.is_success, direct.text
    assert direct.json()["total"] == queued["total"] and direct.json()["daily"] == queued["daily"]


def test_saved_days_are_not_read_again_until_asked(client, auth, db_session, shop):
    run_job(client, auth, db_session)
    shop.calls.clear()
    again = run_job(client, auth, db_session)
    assert again["status"] == "done" and again["total"] == 0 and shop.calls == []
    everything = run_job(client, auth, db_session, refresh=True)
    assert everything["status"] == "done" and everything["total"] > 0 and shop.calls
    with db_session() as db:
        assert db.scalar(select(func.count()).select_from(TikTokOrder)) == 3
        assert db.scalar(select(func.count()).select_from(TikTokTransaction)) == 2


def test_statement_days_after_the_period_stop_once_every_order_is_paid(client, auth, db_session, shop):
    run_job(client, auth, db_session)
    asked = sum(path.endswith("/statements") for path in shop.calls)
    # Two days of the period and two more until the last order is paid: not the two months that could be searched.
    assert asked == 4


def test_a_failed_day_keeps_the_others_and_can_be_resumed(client, auth, db_session, shop):
    good = shop.bills["32"]
    shop.bills["32"] = (LATER, [paid("t3", "103", "80"), {**paid("t4", "103"), "currency": "USD"}])
    job = run_job(client, auth, db_session)
    assert job["status"] == "failed" and job["failed"] == 1 and "VND" in job["errors"][0]["message"]
    assert report(client, auth)["total"]["orders"] == 3  # both order days are there
    shop.bills["32"] = good
    assert client.post(JOB + "/resume", headers=auth).is_success
    tiktok_queue.drain(db_session)
    job = client.get(JOB, headers=auth).json()
    assert job["status"] == "done" and report(client, auth)["total"]["orderSettlement"] == 160


def test_a_refused_key_stops_the_whole_job_at_once(client, auth, db_session, shop):
    import httpx

    shop.refuse = lambda: httpx.Response(403, json={"code": "PERMISSION_DENIED", "message": "needs a paid plan"})
    job = run_job(client, auth, db_session)
    assert job["status"] == "failed" and job["failed"] == job["total"] and len(shop.calls) == 1


def test_one_job_at_a_time_and_cancel(client, auth, db_session, shop, make_user):
    assert client.get(JOB, headers=auth).json() is None
    assert client.post(JOB, headers=auth, params=period()).json()["status"] == "running"
    assert client.post(JOB, headers=auth, params=period()).status_code == 409
    keeper = make_user("kho@example.com", "warehouse")
    for request in (client.get(JOB, headers=keeper), client.post(JOB, headers=keeper, params=period()),
                    client.post(JOB + "/cancel", headers=keeper),
                    client.get(SYNC + "/orders", headers=keeper, params=period())):
        assert request.status_code == 403
    assert client.post(JOB + "/cancel", headers=auth).json()["status"] == "cancelled"
    assert tiktok_queue.drain(db_session) == 0 and shop.calls == []


def test_a_task_of_a_shop_switched_off_reads_nothing(client, auth, db_session, shop):
    client.post(JOB, headers=auth, params=period())
    with db_session() as db:
        db.execute(text("UPDATE tiktok_shops SET enabled = false"))
        db.commit()
    tiktok_queue.drain(db_session)
    assert shop.calls == [] and client.get(JOB, headers=auth).json()["status"] == "failed"


def test_another_workspace_sees_neither_job_nor_orders(client, auth, db_session, shop):
    run_job(client, auth, db_session)
    other = client.post("/api/auth/register", json={"email": "other@example.com", "password": "other-pass-123"}).json()
    headers = {"Authorization": f"Bearer {other['token']}", "X-Workspace-Id": other["me"]["workspaces"][0]["id"]}
    assert client.get(JOB, headers=headers).json() is None
    assert client.get(SYNC + "/orders", headers=headers, params=period()).json()["total"] == 0


def test_orders_are_paged_filtered_and_searched(client, auth, db_session, shop):
    run_job(client, auth, db_session)

    def page(**params):
        response = client.get(SYNC + "/orders", headers=auth, params=period(**params))
        assert response.is_success, response.text
        return response.json()

    first = page(size=2)
    assert first["total"] == 3 and [r["id"] for r in first["rows"]] == ["101", "102"]
    assert [r["id"] for r in page(size=2, page=2)["rows"]] == ["103"]
    assert first["rows"][0] == {"shop": "7", "id": "101", "status": "DELIVERED", "day": FIRST, "state": "settled",
                                "revenue": 100, "net": 80, "bills": [SECOND + " · 31"]}
    assert [r["id"] for r in page(state="excluded")["rows"]] == ["102"]
    assert [r["id"] for r in page(q="32")["rows"]] == ["103"]
    assert page(q="%")["total"] == 0


def test_no_buyer_identity_is_stored(client, auth, db_session, shop):
    run_job(client, auth, db_session)
    with db_session() as db:
        saved = db.execute(select(TikTokOrder.__table__)).all()
    assert "Secret Name" not in str(saved) and "buyer-1" not in str(saved)
    assert {r.province for r in saved} == {"Hà Nội"} and all(len(r.buyer_key) == 64 for r in saved)


def test_screens_read_saved_days_without_calling_tiktoday(client, auth, db_session, shop):
    run_job(client, auth, db_session)
    shop.calls.clear()
    stats = client.get("/api/pnl/tiktok/orders/stats", headers=auth, params=period())
    assert stats.is_success, stats.text
    assert [o["id"] for o in stats.json()["orders"]] == ["101", "103"] and stats.json()["excluded"] == {"cancelled": 1}
    assert stats.json()["orders"][0]["province"] == "Hà Nội"
    returns = client.get("/api/pnl/tiktok/returns", headers=auth, params=period(basis="placed"))
    assert returns.is_success, returns.text
    assert all(s["ok"] for s in returns.json()["shops"]) and [r["order"] for r in returns.json()["rows"]] == ["102"]
    listed = client.get("/api/pnl/tiktok/costs/statements", headers=auth, params=period()).json()
    assert [s["id"] for s in listed["shops"][0]["statements"]] == ["31"]
    detail = client.get("/api/pnl/tiktok/costs/statements/31", headers=auth, params={"shop_id": "7", "detail": True}).json()
    assert detail["sourceTotal"] == 80 and detail["complete"] and detail["transactions"][0]["order_id"] == "101"
    assert shop.calls == []


def test_statistics_say_which_days_are_not_synced(client, auth, db_session, shop):
    run_job(client, auth, db_session)
    shop.calls.clear()
    response = client.get("/api/pnl/tiktok/orders/stats", headers=auth, params=period(FIRST, LATER))
    assert response.status_code == 422 and "chưa đồng bộ" in response.json()["detail"] and shop.calls == []


def test_every_province_survives_being_stored():
    from app.engines.tiktok_orders import _PLACES, _province

    for region, name in _PLACES.values():
        assert _province({"recipient_address": {"province": name}}) == (region, name)


def test_interrupted_tasks_return_to_the_queue(client, auth, db_session, shop):
    client.post(JOB, headers=auth, params=period())
    with db_session() as db:
        first = tiktok_queue.claim(db)
    assert first is not None
    tiktok_queue.requeue(db_session)
    with db_session() as db:
        assert db.get(TikTokSyncTask, first).status == "queued"
    tiktok_queue.drain(db_session)
    assert client.get(JOB, headers=auth).json()["status"] == "done"


def test_a_recent_day_is_read_again_although_it_was_saved(client, auth, db_session, shop):
    run_job(client, auth, db_session)
    with db_session() as db:
        # As if the days had been read a week after they ended: returns can still arrive.
        db.execute(text("UPDATE tt_sync_days SET synced_at = day + interval '8 days'"))
        db.commit()
    shop.calls.clear()
    again = run_job(client, auth, db_session)
    assert again["status"] == "done" and sum(p.endswith("/orders/search") for p in shop.calls) == 2


def test_an_order_without_money_yet_is_left_out_not_the_whole_report(client, auth, db_session, shop):
    shop.orders.append(order("104", SECOND))  # placed, but in no statement and no estimate
    run_job(client, auth, db_session)
    assert report(client, auth)["total"]["unmatched"] == 1
    quick = client.get("/api/pnl/tiktok", headers=auth, params=period(automatic_only=True)).json()
    assert quick["total"]["orders"] == 2 and quick["total"]["gmv"] == 200
    assert any(issue.startswith("1 đơn chưa có số tiền") for issue in quick["api"]["issues"])
    assert not quick["quality"]["ready"] and all(row["profit"] is None for row in quick["productAnalysis"]["trend"])


def test_costing_reads_synced_orders_and_tries_a_new_price_on_them(client, auth, db_session, shop):
    client.put("/api/costs/unit", headers=auth, json={"key": "MIU88", "cost": 30_000})
    run_job(client, auth, db_session)
    shop.calls.clear()
    made = client.get("/api/costs/analysis", headers=auth, params=period())
    assert made.is_success, made.text
    rows = [r for r in made.json()["rows"] if r["channel"] == "tiktok"]
    # The cancelled order sold nothing.
    assert sum(r["qty"] for r in rows) == 2 and sum(r["cost"] for r in rows) == 60_000 and not made.json()["notice"]
    tried = client.post("/api/costs/preview", headers=auth, params=period(), json={"key": "MIU88", "cost": 35_000})
    assert tried.is_success, tried.text
    assert [(i["channel"], i["delta"]) for i in tried.json()["impact"]] == [("tiktok", -10_000)] and shop.calls == []
    gap = client.get("/api/costs/analysis", headers=auth, params=period(FIRST, LATER)).json()
    assert not gap["rows"] and "chưa đồng bộ" in gap["notice"]


def test_transfers_are_saved_and_matched_with_the_bank(client, auth, db_session, shop):
    # Two statements paid together: one transfer, one date.
    for bill in shop.paid.values():
        bill.update(payment_id="P1", payment_time=at(LATER, 12))
    got = client.post(f"{SYNC}/payouts", headers=auth, params=period(FIRST, LATER))
    assert got.is_success, got.text
    assert got.json() == {"statements": 2} and all("orders" not in path and "transactions" not in path for path in shop.calls)
    with db_session() as db:
        ws = uuid.UUID(auth["X-Workspace-Id"])
        db.add(FactRow(workspace_id=ws, channel="global", kind="bankRows", key="b1", row_date=date.fromisoformat(LATER),
                       payload={"fields": {"Số tiền": "160"}}))
        db.commit()
    result = client.get("/api/reconcile", headers=auth, params=period(FIRST, LATER)).json()
    assert result["from_tiktok"] and result["settlement_rows"] == 2
    assert [(m["payout"], m["amount"]) for m in result["matched"]] == [("P1", 160)] and not result["payout_unmatched"]


def test_the_settlement_window_reads_only_what_was_saved(client, auth, db_session, shop):
    path = f"{SYNC}/statements"
    empty = client.get(path, headers=auth, params=period(FIRST, LATER)).json()["shops"][0]
    assert empty["statements"] == [] and empty["missing_days"] == empty["days"] == 4 and shop.calls == []
    run_job(client, auth, db_session, date_to=LATER)
    shop.calls.clear()
    saved = client.get(path, headers=auth, params=period(FIRST, LATER)).json()["shops"][0]
    assert [(s["id"], s["settlement"]) for s in saved["statements"]] == [("32", 80), ("31", 80)]
    assert saved["missing_days"] == 0 and saved["pending"] == {"count": 0, "settlement": 0} and saved["synced_at"]
    detail = client.get("/api/pnl/tiktok/costs/statements/31", headers=auth, params={"shop_id": "7", "detail": True})
    assert detail.json()["transactions"][0]["order_id"] == "101" and shop.calls == []


def day_ago(n):
    return (datetime.now(tt.VN_TZ).date() - timedelta(days=n)).isoformat()


def test_a_day_not_synced_yet_does_not_blank_the_period(client, auth, db_session, shop):
    shop.orders.append(order("201", day_ago(1)))
    run_job(client, auth, db_session, date_from=day_ago(2), date_to=day_ago(1))
    made = client.get("/api/pnl/tiktok", headers=auth, params=period(day_ago(2), day_ago(0), automatic_only=True)).json()
    assert made["through"] == day_ago(1) and made["to"] == day_ago(1)
    assert not any("Chưa đủ dữ liệu" in issue for issue in made["api"]["issues"]) and made["missing_days"] == []
    home = client.get("/api/pnl/overview", headers=auth, params=period(day_ago(2), day_ago(0))).json()
    assert home["reports"]["tiktok"]["through"] == day_ago(1)
    stats = client.get("/api/pnl/tiktok/orders/stats", headers=auth, params=period(day_ago(2), day_ago(0)))
    assert stats.is_success, stats.text
    assert stats.json()["through"] == day_ago(1) and [o["id"] for o in stats.json()["orders"]] == ["201"]
    # A gap older than the latest days still shows no total.
    old = client.get("/api/pnl/tiktok/orders/stats", headers=auth, params=period(day_ago(6), day_ago(0)))
    assert old.status_code == 422


def test_the_server_syncs_once_a_day_up_to_yesterday(client, auth, db_session, shop):
    run_job(client, auth, db_session, date_from=day_ago(3), date_to=day_ago(2))
    morning = datetime.now(tt.VN_TZ).replace(hour=7)
    with db_session() as db:
        assert tiktok_queue.auto_sync(db, morning.replace(hour=5)) == 0
        assert tiktok_queue.auto_sync(db, morning) == 1
        assert tiktok_queue.auto_sync(db, morning) == 0
    job = client.get(JOB, headers=auth).json()
    assert job["from"] == day_ago(3) and job["to"] == day_ago(1) and job["total"] > 0
    tiktok_queue.drain(db_session)
    assert client.get(JOB, headers=auth).json()["status"] == "done"


def test_the_report_sends_totals_and_the_drawers_ask_for_lines(client, auth, db_session, shop):
    shop.orders.append(order("104", FIRST))
    shop.bills["33"], shop.paid["33"] = (SECOND, [paid("t4", "104")]), {}
    run_job(client, auth, db_session)
    shop.calls.clear()
    made = client.get("/api/pnl/tiktok", headers=auth, params=period(automatic_only=True, compact=True))
    assert made.is_success, made.text
    body = made.json()
    assert "feeLedger" not in body and all("lines" not in p for p in body["productAnalysis"]["products"])
    charge = next(c for c in body["feeSections"]["regular"] if c["name"] == "Phí giao dịch")
    assert charge["amount"] == -60 and charge["count"] == 3 and "lines" not in charge
    asked = period(group="fee", name="Phí giao dịch")
    page = client.get("/api/pnl/tiktok/fee-lines", headers=auth, params={**asked, "size": 2}).json()
    assert page["total"] == 3 and page["amount"] == -60 and len(page["rows"]) == 2
    found = client.get("/api/pnl/tiktok/fee-lines", headers=auth, params={**asked, "q": "104"}).json()
    assert [(r["order"], r["amount"], r["revenue"]) for r in found["rows"]] == [("104", -20, 100)]
    code = body["productAnalysis"]["products"][0]["code"]
    lines = client.get("/api/pnl/tiktok/product-lines", headers=auth, params=period(code=code)).json()
    assert lines["orders"]["total"] == 3 and sum(s["qty"] for s in lines["skus"]) == 3
    assert sum(d["revenue"] for d in lines["daily"]) == 300 and shop.calls == []
