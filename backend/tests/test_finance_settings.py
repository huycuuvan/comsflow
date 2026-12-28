from datetime import date

from app.engines import finance_alerts as alerts

DAY = "2026-11-20"
TODAY = date.fromisoformat(DAY)
PERIOD = "?date_from=" + DAY + "&date_to=" + DAY
ROOT = "/api/settings/finance/"


def sample():
    report = dict(daily=[dict(date=DAY)], quality={"ads_missing": False}, ads=dict(source="imported", covered_days=[DAY]),
                  total=dict(gmvAfter=800, settleAfter=560, adsRaw=180, adsTax=18, ops=100, taxDeduction=0),
                  diagnostics={"actualRefund": 120, "grossSeller": 1000})
    channel = dict(channel="tiktok", gmv=1000, additional_expense=30, profit=75, ads=198, cogs=360)
    return {"from": DAY, "to": DAY, "channels": [channel], "reports": {"tiktok": report},
            "expense_allocation": {"lines": [], "unmatched": []}}


def test_ratios_use_net_and_measured_returns():
    values = {r["metric"]: r for r in alerts.evaluate(sample(), alerts.defaults(), TODAY)}
    assert {k: v["value"] for k, v in values.items()} == dict(ads=24.75, cogs=45, fees=30, ops=16.25, margin=9.375, refund=12)
    assert not values["cogs"]["triggered"]  # strict threshold
    assert len(alerts.alerts(sample(), alerts.defaults(), TODAY)) == 5


def test_do_not_assume_missing_values_are_zero():
    data = sample()
    data["reports"]["tiktok"]["quality"]["cost_warnings"] = 1
    data["reports"]["tiktok"]["ads"]["covered_days"] = []
    data["expense_allocation"]["unmatched"] = [{"channel": "tiktok"}]
    rows = alerts.evaluate(data, alerts.defaults(), TODAY)
    assert {r["metric"] for r in rows if r["reason"]} == {"ads", "cogs", "ops", "margin"}
    assert {r["metric"] for r in rows if r["triggered"]} == {"fees", "refund"}
    data["from"] = "2026-11-19"
    assert not alerts.alerts(data, alerts.defaults(), TODAY)
    data["from"] = DAY
    data["reports"]["tiktok"]["total"]["gmvAfter"] = 0
    assert [x["code"] for x in alerts.alerts(data, alerts.defaults(), TODAY)] == ["threshold-refund"]


def test_disabled_severity_and_selected_channel():
    rules = alerts.defaults()
    rules["ads"]["enabled"] = False
    rules["fees"]["channels"] = ["shopee"]
    rules["refund"]["severity"] = "info"
    found = {r["code"]: r["severity"] for r in alerts.alerts(sample(), rules, TODAY)}
    assert found == {"threshold-ops": "warning", "threshold-margin": "danger", "threshold-refund": "info"}


def test_shopee_uses_actual_refunds_and_retail_has_no_ads():
    data = sample()
    sp = dict(channel="shopee", gmv=850, additional_expense=50, profit=75, fees=200, ads=0, cogs=360)
    retail = dict(channel="retail", gmv=100, additional_expense=0, other_direct=5, profit=-10, ads=0, cogs=95)
    data["channels"] = [sp, retail]
    data["reports"] = {
        "retail": dict(daily=[{"date": DAY}], quality={}),
        "shopee": dict(daily=[{"date": DAY}], orders=[dict(returnFlagUnquantified=False)],
                       total=dict(gross=1000, returnedRevenue=150, returnReserve=50, fees=200, agency=20,
                                  adsBeforeTax=0, adsVat=0), quality=dict(adsComplete=False))}
    rows = alerts.evaluate(data, alerts.defaults(), TODAY)
    assert {x["metric"] for x in rows if x["channel"] == "retail"} == {"cogs", "margin", "ops"}
    assert next(x["value"] for x in rows if x["metric"] == "refund") == 15
    data["reports"]["shopee"]["orders"][0]["returnFlagUnquantified"] = True
    assert all(r["reason"] for r in alerts.evaluate(data, alerts.defaults(), TODAY) if r["channel"] == "shopee")


def test_rules_validate_history_and_isolation(client, auth):
    url = ROOT + "alerts"
    history = ROOT + "history"
    assert client.get(history).status_code in (401, 403)
    assert client.get(url + PERIOD).status_code in (401, 403)
    before = client.get(url + PERIOD, headers=auth).json()
    assert all(r["value"] is None and not r["triggered"] for r in before["results"])
    config = before["rules"]
    for change in ({"threshold": -1}, {"threshold": 101}, {"channels": ["retail"]}, {"channels": []},
                   {"severity": "unknown"}, {"channels": ["shopee", "shopee"]}, {"enabled": "false"}):
        payload = dict(expected=config, rules={"ads": {**config["ads"], **change}})
        assert client.put(url, headers=auth, json=payload).status_code == 422
    payload = dict(expected=config, rules={"ads": {**config["ads"], "threshold": 12.5, "channels": ["tiktok"]}})
    assert client.put(url, headers=auth, json=payload).json()["ads"]["threshold"] == 12.5
    assert client.put(url, headers=auth, json=payload).status_code == 409
    assert client.get(url + PERIOD, headers=auth).json()["rules"]["ads"]["channels"] == ["tiktok"]
    record, = client.get(history, headers=auth).json()["items"]
    assert record["changes"]["ads"] == {"before": config["ads"], "after": payload["rules"]["ads"]}
    assert client.get("/api/alerts" + PERIOD, headers=auth).is_success
    other = client.post("/api/auth/register", json={"email": "other-settings@example.com", "password": "settings-test-123"}).json()
    headers = {"Authorization": f"Bearer {other['token']}", "X-Workspace-Id": other["me"]["workspaces"][0]["id"]}
    assert client.get(history, headers=headers).json()["items"] == []
    assert client.get(url + PERIOD, headers=headers).json()["rules"] == config
    assert client.get(history, headers={**headers, "X-Workspace-Id": auth["X-Workspace-Id"]}).status_code == 403


def test_formula_audit_updates_only_changed_fields(client, auth):
    url = "/api/settings/tiktok"
    body = {"returnRate": 7.5, "adsVat": 0, "_expected": {"returnRate": 5, "adsVat": 0}}
    assert client.put(url, headers=auth, json=body).json()["returnRate"] == 7.5
    assert client.put(url, headers=auth, json=body).status_code == 409
    record, = client.get(ROOT + "history", headers=auth).json()["items"]
    assert record["changes"] == {"returnRate": {"before": 5, "after": 7.5}}
    assert record["group"] == "tiktok" and record["at"] and record["user"]
    assert client.get(ROOT + "history?offset=20", headers=auth).json()["items"] == []
