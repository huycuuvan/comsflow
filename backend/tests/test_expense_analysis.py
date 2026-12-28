from app.engines import expense_analysis as analysis
from app.engines.finance_planning import INPUTS


def fixed(**changes):
    return {"kind": "fixed", "name": "Kho", "category": "Mặt bằng", "status": "approved",
            "period_start": "2024-03-01", "period_end": "2024-03-03", "amount": 33000,
            "vat_rate": 10, "vat_included": True, "deduct_vat": True,
            "allocation_shares": {"shopee": 60, "tiktok": 40}, "allocation_basis": "days", **changes}


def variable(**changes):
    return {"kind": "variable", "name": "Đóng gói", "driver": "order", "unit_amount": 1100, "vat_rate": 10,
            "vat_included": True, "deduct_vat": True, "channels": ["retail"], "status": "approved", **changes}


def test_preview_vat_and_partial_dates():
    r = analysis.preview(fixed(), {}, "2024-03-02", "2024-03-03", 50)
    assert r["total"] == 20000
    assert {x["channel"]: x["amount"] for x in r["lines"]} == {"shopee": 12000, "tiktok": 8000}
    assert not analysis.preview(fixed(allocation_basis="once"), {}, "2024-03-02", "2024-03-03", 50)["inPeriod"]
    assert analysis.preview(fixed(deduct_vat=False), {}, "2024-03-01", "2024-03-03", 50)["total"] == 33000


def test_variable_partial_and_missing_source():
    basis = {"gmv": {"retail": {"2024-03-01": -500, "2024-03-02": 110000}}, "orders": {}}
    r = analysis.preview(variable(driver="revenue", rate_percent=2), basis, "2024-03-01", "2024-03-03", 50)
    assert r["total"] == 2000 and "2/3" in r["lines"][0]["reason"]
    assert analysis.preview(variable(), basis, "2024-03-01", "2024-03-02", 50)["lines"][0]["amount"] is None
    basis["orders"]["retail"] = {"2024-03-01": 3}
    assert analysis.preview(variable(), basis, "2024-03-01", "2024-03-01", 50)["total"] == 3000


def test_duplicate_detection_does_not_mix_channels_or_periods():
    rows = [fixed(id="1"), fixed(id="2", name="  KHO "), fixed(id="3", period_start="2024-03-02"),
            variable(id="4"), variable(id="5", channels=["shopee"])]
    assert analysis.duplicate_keys(rows, 50) == {"1", "2"}


def test_operating_budget_separates_direct_costs_and_tax():
    payload = {"gmv": 100000, "rates": ["variable"], "values": dict.fromkeys(INPUTS, 0)}
    payload["values"]["variable"] = 1000
    ov = {"to": "2024-03-31", "expense_allocation": {"lines": [], "unmatched": []},
          "channels": [{"channel": "tiktok", "other_direct": 9000}],
          "reports": {"tiktok": {"total": {"ops": 6000, "taxDeduction": 3000}}}}
    result = analysis.budgets("2024-03", ov, [{"channel": "all", "payload": payload}], [], [])
    v = result["groups"][1]
    assert v["budget"] == 10000 and v["spent"] == v["direct"] == 6000


def test_expense_report_draft_preview_and_totals(client, auth):
    date = "?date_from=2024-03-02&date_to=2024-03-03"
    path = "/api/expenses/analysis" + date
    assert client.get(path).status_code in (401, 403)
    assert client.get("/api/expenses/analysis?date_from=2024-03-31&date_to=2024-03-01", headers=auth).status_code == 422
    r = client.post("/api/expenses/preview" + date, headers=auth, json=fixed())
    assert r.status_code == 200 and r.json()["total"] == 20000
    assert client.get("/api/expenses", headers=auth).json() == []
    for item in [fixed(), fixed(status="draft"), variable()]:
        assert client.post("/api/expenses", headers=auth, json=item).status_code == 201
    for channel in ["all", "retail", "shopee"]:
        assert client.post("/api/budgets", headers=auth, json={"category": "Mặt bằng", "channel": channel,
                           "month": "2024-03", "amount": 12000}).is_success
    data = client.get(path, headers=auth).json()
    pnl = client.get("/api/pnl/overview" + date, headers=auth).json()
    assert data["total"] == round(pnl["expense_allocation"]["total"]) == 20000
    assert data["previousTo"] == "2024-03-01" and sum(data["previous"].values()) == 10000
    assert {g["scope"]: g["spent"] for g in data["budget"]["groups"]} == {"all": 30000, "retail": 0, "shopee": 18000}
    assert sum(sum(l["daily"].values()) for item in data["items"] for l in item["lines"]) == 20000
    assert not next(i for i in data["items"] if i["status"] == "draft")["lines"]
    assert next(i for i in data["items"] if i["kind"] == "variable")["lines"][0]["reason"]
    other = client.post("/api/auth/register", json={"email": "cost-alt@example.com", "password": "expense-test-123"}).json()
    headers = {"Authorization": f"Bearer {other['token']}", "X-Workspace-Id": other["me"]["workspaces"][0]["id"]}
    assert client.get(path, headers=headers).json()["items"] == []


def test_reconcile_fractional_costs_by_type_before_distributing_to_expenses():
    lines = [{"expense_id": str(i), "channel": "retail", "kind": "fixed" if i < 3 else "variable-order",
              "amount": 10.4 if i < 3 else 5.3} for i in range(5)]
    amounts = analysis.posted({"expense_allocation": {"total": 41.8, "lines": lines}})
    assert sum(amounts.values()) == 42
    assert sum(v for (key, _), v in amounts.items() if int(key) < 3) == 31


def test_preview_duplicate_excludes_current_expense(client, auth):
    path = "/api/expenses/preview?date_from=2024-03-01&date_to=2024-03-03"
    item = client.post("/api/expenses", headers=auth, json=fixed()).json()
    assert client.post(path, headers=auth, json=fixed()).json()["duplicate"]
    assert not client.post(path + "&expense_id=" + item["id"], headers=auth, json=fixed()).json()["duplicate"]
