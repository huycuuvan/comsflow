"""Syncing one period must not hide imported files for other periods, nor read statements forever."""
import uuid
from datetime import date

from app.models import FactRow
from app.services import finance_tiktok_sync
from tests.test_tiktok_dashboard import order, quick
from tests.test_tiktok_sync import DAY, NEXT, own_shop, read, transaction, transport

OLD = "2025-01-15"


def add_file_row(db_session, auth, day):
    payload = {"Loại giao dịch": "Đơn hàng", "Ngày tạo giao dịch": day + " 10:00", "ID đơn hàng/điều chỉnh": "9001",
               "Số tiền quyết toán ước tính": 80000, "Số lượng": 1, "Tên sản phẩm": "Áo MIU88", "Tên SKU": "Đen M",
               "Tổng doanh thu": 100000, "Tổng phụ sau giảm giá của người bán": 100000,
               "Tổng phụ của khoản hoàn tiền sau giảm giá của người bán": 0}
    with db_session() as db:
        db.add(FactRow(workspace_id=uuid.UUID(auth["X-Workspace-Id"]), channel="tiktok", kind="tiktokRows",
                       key="file|" + day, row_date=date.fromisoformat(day), payload=payload))
        db.commit()


def test_never_synced_period_keeps_using_its_file(client, auth, db_session, monkeypatch):
    own_shop(db_session, auth, "7")
    add_file_row(db_session, auth, OLD)
    transport(monkeypatch, {"orders": [order("1")], "lines": [transaction()]})
    assert read(client, auth).is_success
    old = quick(client, auth, OLD, OLD)
    assert "api" not in old and old["total"]["gmv"] == 100000
    assert "api" in quick(client, auth)  # the synced day still reads the sync
    assert "api" in quick(client, auth, DAY, NEXT)  # half synced: still says what is missing


def test_old_period_reads_a_limited_number_of_statement_windows(client, auth, db_session, monkeypatch):
    own_shop(db_session, auth, "7")
    transport(monkeypatch, {})  # one delivered order that never gets a statement
    asked = []
    real = finance_tiktok_sync.tt.connect

    def counting():
        context = real()
        api = context.__enter__()
        inner = api.statements
        api.statements = lambda *a, **kw: asked.append(1) or inner(*a, **kw)
        return context

    monkeypatch.setattr(finance_tiktok_sync.tt, "connect", counting)
    response = read(client, auth)
    assert response.is_success, response.text
    assert len(asked) == 1 + finance_tiktok_sync.LATE_WINDOWS
    assert response.json()["total"]["unmatched"] == 1
