import uuid

from app.models import FactRow


def test_costs_keep_ad_spend_when_campaign_name_is_missing(client, auth, db_session):
    day = "2025-01-06"
    with db_session() as db:
        for i, fields in enumerate(({}, {"name": None}, {"name": "   "}, {"name": "Áo mùa hè"})):
            db.add(FactRow(workspace_id=uuid.UUID(auth["X-Workspace-Id"]), channel="tiktok",
                           kind="campaignRows", key=f"ads-{i}",
                           payload={"periodStart": day, "periodEnd": day, "spend": (i + 1) * 1000,
                                    "code": f"SP{i}", **fields}))
        db.commit()

    response = client.get("/api/pnl/tiktok/costs", headers=auth, params={"date_from": day, "date_to": day})
    assert response.status_code == 200
    report = response.json()
    assert report["sources"]["video"] == 10000
    assert [(row["code"], row["name"], row["spend"]) for row in report["campaigns"]] == [
        ("SP3", "Áo mùa hè", 4000),
        ("SP2", "Chưa có tên chiến dịch", 3000),
        ("SP1", "Chưa có tên chiến dịch", 2000),
        ("SP0", "Chưa có tên chiến dịch", 1000),
    ]
