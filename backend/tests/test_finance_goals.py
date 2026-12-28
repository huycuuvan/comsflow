"""A profit goal with missing ADS has no actual figure yet; the list must still load."""
import uuid
from datetime import date

from app.models import FactRow

HEAD = {"Loại giao dịch": "Đơn hàng", "Ngày tạo giao dịch": "2025-03-05 10:00", "ID đơn hàng/điều chỉnh": "9001",
        "Số tiền quyết toán ước tính": 80000, "Số lượng": 1, "Tên sản phẩm": "Áo MIU88", "Tên SKU": "Đen M",
        "Tổng doanh thu": 100000, "Tổng phụ sau giảm giá của người bán": 100000,
        "Tổng phụ của khoản hoàn tiền sau giảm giá của người bán": 0}


def test_profit_goal_without_ads_lists_instead_of_failing(client, auth, db_session):
    with db_session() as db:
        db.add(FactRow(workspace_id=uuid.UUID(auth["X-Workspace-Id"]), channel="tiktok", kind="tiktokRows",
                       key="9001", row_date=date(2025, 3, 5), payload=HEAD))
        db.commit()
    for metric in ("profit", "revenue"):
        body = {"month": "2025-03", "metric": metric, "channel": "all", "target": 1_000_000}
        assert client.post("/api/goals", headers=auth, json=body).status_code == 201
    for legacy in (True, False):
        response = client.get("/api/goals", headers=auth, params={"legacy": legacy})
        assert response.status_code == 200, response.text
        goals = {g["metric"]: g for g in response.json()}
        assert goals["profit"]["actual"] is None and goals["profit"]["progress"] == 0
        assert goals["revenue"]["actual"] == 100000 and goals["revenue"]["progress"] == 0.1
