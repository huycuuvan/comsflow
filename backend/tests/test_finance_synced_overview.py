"""Overview and the screens built on it read the synced TikTok days, and keep the computed answer until data changes."""
from app.services import finance, finance_cache
from tests.test_tiktok_queue import FIRST, LATER, SECOND, period, run_job, shop  # noqa: F401  (``shop`` is a fixture)

OVERVIEW = "/api/pnl/overview"


def tiktok(client, auth, first=FIRST, last=SECOND):
    response = client.get(OVERVIEW, headers=auth, params=period(first, last))
    assert response.is_success, response.text
    body = response.json()
    return next(c for c in body["channels"] if c["channel"] == "tiktok"), body["reports"]["tiktok"]


def test_overview_shows_synced_orders_and_says_when_days_are_missing(client, auth, db_session, shop):
    assert tiktok(client, auth)[0]["gmv"] == 0
    run_job(client, auth, db_session)
    channel, report = tiktok(client, auth)
    assert channel["gmv"] == 200 and channel["orders"] == 2 and not channel["ready"]
    assert [day["date"] for day in report["daily"]] == [FIRST, SECOND]
    orders = client.get("/api/pnl/tiktok/orders", headers=auth, params=period()).json()
    assert [(d["date"], d["orders"]) for d in orders["daily"]] == [(FIRST, 1), (SECOND, 1)]
    channel, report = tiktok(client, auth, FIRST, LATER)  # days never synced: no partial total
    assert channel["gmv"] == 0 and any("Chưa đủ dữ liệu" in w for w in report["warnings"])


def test_a_report_is_computed_once_until_something_is_written(client, auth, db_session, shop, monkeypatch):
    run_job(client, auth, db_session)
    finance_cache._entries.clear()
    built = []
    real = finance.tiktok_report
    monkeypatch.setattr(finance, "tiktok_report", lambda *a, **kw: built.append(1) or real(*a, **kw))
    quick = {**period(), "automatic_only": True}
    first = client.get("/api/pnl/tiktok", headers=auth, params=quick)
    again = client.get("/api/pnl/tiktok", headers=auth, params=quick)
    assert first.content == again.content and len(built) == 1
    assert tiktok(client, auth)[0] == tiktok(client, auth)[0] and len(built) == 2
    assert client.put("/api/costs/unit", headers=auth, json={"key": "MIU88", "cost": 30}).is_success
    changed = client.get("/api/pnl/tiktok", headers=auth, params=quick).json()
    assert len(built) == 3 and changed["total"]["cogs"] == 60
    plain = client.get("/api/pnl/tiktok", headers={**auth, "Accept-Encoding": "identity"}, params=quick)
    assert "content-encoding" not in plain.headers and plain.json() == changed


def test_another_workspace_never_gets_a_kept_answer(client, auth, db_session, shop):
    run_job(client, auth, db_session)
    assert tiktok(client, auth)[0]["gmv"] == 200
    other = client.post("/api/auth/register", json={"email": "other@example.com", "password": "other-pass-123"}).json()
    theirs = {"Authorization": f"Bearer {other['token']}", "X-Workspace-Id": other["me"]["workspaces"][0]["id"]}
    assert tiktok(client, theirs)[0]["gmv"] == 0
