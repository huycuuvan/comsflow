from datetime import date

from app.engines.finance_planning import INPUTS, month_bounds, project


def budget():
    values = dict.fromkeys(INPUTS, 0)
    values.update(refund=500, other=1500, ads=600_000_000, cogs=4000, fixed=300_000_000, variable=200_000_000, profit=1800)
    return {"version": 0, "gmv": 5_000_000_000, "rates": ["refund", "other", "cogs", "profit"], "values": values}


def test_plan_reconciles_gmv_costs_and_profit():
    v = budget()
    result = project(v)
    assert result["net"] == 4_750_000_000
    assert result["expected"] == result["profit"] == 900_000_000
    v["values"].update(adsTax=60_000_000, adjustment=-10_000_000)
    assert project(v)["expected"] == 830_000_000
    assert month_bounds("2024-02", date(2024, 3, 1))[2] == 29
    assert month_bounds("2024-02", date(2024, 1, 31))[2] == 0


def test_plan_save_read_guard_and_overview(client, auth):
    url = "/api/planning/2024-02/tiktok"
    v = budget()
    assert client.put(url + "/budget", json=v, headers=auth).status_code == 200
    assert client.put(url + "/budget", json=v, headers=auth).status_code == 409
    v["version"] = 1
    v["values"]["profit"] = 10001
    assert client.put(url + "/budget", json=v, headers=auth).status_code == 422
    v["values"]["profit"] = 1000
    assert client.put(url + "/budget", json=v, headers=auth).status_code == 200
    response = client.get(url, headers=auth).json()
    assert response["plans"]["tiktok"]["targets"]["profit"] == 500_000_000
    assert response["reports"]["tiktok"]["actual"] == {}
    goals = client.get("/api/goals", headers=auth).json()
    assert len(goals) == 2 and all(g["managed"] and g["actual"] is None for g in goals)


def test_action_history_dates_and_scope(client, auth):
    path = "/api/planning/2024-02/"
    url = path + "all/actions"
    body = {"version": 0, "title": "Booking", "owner": "Marketing", "unit": "KOC", "target": 10,
            "done": 0, "start": "2024-02-01", "due": "2024-02-22", "link": "gmv"}
    assert client.put(url, headers=auth, json={**body, "due": "2024-03-01"}).status_code == 422
    saved = client.put(url, headers=auth, json=body).json()
    update = {**body, **saved, "done": 7}
    assert client.put(path + "retail/actions", headers=auth, json=update).status_code == 404
    assert client.put(url, headers=auth, json=update).status_code == 200
    assert client.put(url, headers=auth, json=update).status_code == 409
    rows = client.get(path + "all", headers=auth).json()["actions"]
    assert [v["done"] for v in rows[0]["history"]] == [7, 0]
    assert client.put(url, headers=auth, json={**update, "version": 2, "archived": True}).status_code == 200
    assert client.get(path + "all", headers=auth).json()["actions"][0]["archived"]
    new = client.post("/api/auth/register", json={"email": "new@example.org", "password": "other-correct-horse"}).json()
    headers = {"Authorization": "Bearer " + new["token"], "X-Workspace-Id": new["me"]["workspaces"][0]["id"]}
    assert not client.get(path + "all", headers=headers).json()["actions"]
    assert client.put(url, headers=headers, json=update).status_code == 404
