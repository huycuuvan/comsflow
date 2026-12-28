"""Synthetic TikToday orders + existing return records only."""
import json
from contextlib import nullcontext
from datetime import timedelta
from uuid import UUID

from app.models_returns import ReturnCase, ReturnItem
from app.models_returns_v25 import ReturnCaseExtras
from app.services import tiktoday
from tests.test_tiktok_order_stats import DAY, DATES, order
from tests.test_tiktoday import client as transport, ok, own_shop

URL = "/api/pnl/tiktok/returns"


def record(db, ws, oid, rid, **fields):
    case = ReturnCase(workspace_id=ws, shop=fields.pop("shop", "Shop thử"), number=rid, external_id=rid,
                      order_channel=fields.pop("channel", "tiktok"), order_number=oid, ordered_at=DAY, return_date=DAY.date(),
                      requested_at=fields.pop("requested_at", DAY), **fields)
    case.items.append(ReturnItem(workspace_id=ws, item_key=rid, product_code="MIU68", qty_expected=1, variation="Đen, L"))
    db.add(case)
    db.flush()
    return case


def mock(monkeypatch, handler):
    monkeypatch.setattr(tiktoday, "connect", lambda: nullcontext(transport(handler)))


def test_cohort_partial_refund_multiple_requests_and_redelivery(client, auth, db_session, monkeypatch):
    own_shop(db_session, auth, "7", linked=True)
    ws = UUID(auth["X-Workspace-Id"])
    with db_session() as db:
        record(db, ws, "1", "R1", refund_only=True, refund_paid=True, refund_amount=50000, order_amount=120000,
               requested_at=DAY + timedelta(days=2))
        record(db, ws, "1", "R2", platform_status="REJECTED", refund_amount=60000)
        record(db, ws, "2", "F1", workflow="delivery_failed", obligation="required", expected_at=DAY.date())
        red = record(db, ws, "3", "F2", workflow="delivery_failed")
        db.add(ReturnCaseExtras(case_id=red.id, workspace_id=ws, redelivery_confirmed=True))
        record(db, ws, "5", "OTHER", channel="shopee")
        record(db, ws, "6", "OLD", source_inactive=True)
        db.commit()
    rows = [order("1", recipient_address={"province": "Hà Nội", "phone": "secret"}),
            order("2", "CANCELLED"), order("3", "CANCELLED"), order("4", "CANCELLED", cancellation_initiator="BUYER")]
    rows[0]["line_items"] *= 2
    mock(monkeypatch, lambda req: ok({"orders": rows, "total_count": 4}))
    result = client.get(URL, headers=auth, params=DATES)
    assert result.status_code == 200
    data = result.json()
    assert data["shops"][0]["totals"]["code"] == {"MIU68": 4}
    assert "secret" not in result.text
    by_id = {r.get("request", r["order"]): r for r in data["rows"]}
    assert set(by_id) == {"R1", "R2", "F1", "F2", "4"} and len(data["rows"]) == 5
    assert by_id["R1"]["partial"] and by_id["R1"]["kind"] == "regular_refund"
    assert by_id["R1"]["paid"] and by_id["R1"]["event"] == "2025-01-04"
    assert by_id["R2"]["rejected"] and not by_id["R2"]["paid"]
    assert by_id["F1"]["overdue"] and by_id["F1"]["awaiting"] and by_id["F1"]["kind"] == "failed"
    assert by_id["F2"]["kind"] == "redelivered" and not by_id["F2"]["awaiting"]
    assert by_id["4"]["kind"] == "cancel" and by_id["4"]["actor"] == "BUYER"


def test_event_period_uses_cancel_day_and_all_pages(client, auth, db_session, monkeypatch):
    own_shop(db_session, auth, "7", linked=True)
    def handler(req):
        assert json.loads(req.content)["order_status"] == "CANCELLED"
        if req.url.params.get("page_token") == "next":
            return ok({"orders": [order("2", "CANCELLED", cancel_time=int(DAY.timestamp()),
                                        create_time=int(DAY.timestamp()) - 86400, cancel_reason="Giao gói hàng thất bại")],
                       "total_count": 2})
        return ok({"orders": [order("1", "CANCELLED", cancel_time=int(DAY.timestamp()) + 86400)],
                   "total_count": 2, "next_page_token": "next"})
    mock(monkeypatch, handler)
    data = client.get(URL, headers=auth, params={**DATES, "basis": "event"}).json()
    row, = data["rows"]
    assert row["kind"] == "failed" and row["day"] == "2025-01-02" and row["placed"] == "2025-01-01"
    assert not data["shops"][0]["totals"]["day"]


def test_incomplete_shop_preserves_local_cases_without_exposing_partial_totals(client, auth, db_session, monkeypatch):
    own_shop(db_session, auth, "7", linked=True)
    with db_session() as db:
        record(db, UUID(auth["X-Workspace-Id"]), "2", "R1", refund_paid=True, financial_conflict=True, refund_amount=123)
        db.commit()
    mock(monkeypatch, lambda req: ok({"orders": [order("1", "CANCELLED")], "total_count": 2}))
    data = client.get(URL, headers=auth, params=DATES).json()
    assert not data["shops"][0]["ok"] and not data["shops"][0]["totals"]
    row, = data["rows"]
    assert row["request"] == "R1" and not row["matched"] and row["refund"] is None and not row["paid"]
    assert client.get(URL, headers=auth, params={**DATES, "date_to": "2025-03-01"}).status_code == 422


def test_cancelled_line_keeps_only_affected_variant(client, auth, db_session, monkeypatch):
    own_shop(db_session, auth, "7", linked=True)
    sale = order("1")
    sale["line_items"].append({"id": "b", "display_status": "CANCELLED", "cancel_user": "SELLER", "sku_name": "Xanh, M"})
    mock(monkeypatch, lambda req: ok({"orders": [sale]}))
    row, = client.get(URL, headers=auth, params=DATES).json()["rows"]
    assert row["partial"] and row["actor"] == "SELLER" and len(row["lines"]) == 1
    assert row["lines"][0]["sku"] == "Xanh, M"


def test_handover_and_shop_must_be_verified(client, auth, db_session, monkeypatch):
    own_shop(db_session, auth, "7", linked=True)
    with db_session() as db:
        ws = UUID(auth["X-Workspace-Id"])
        record(db, ws, "1", "F1", workflow="delivery_failed", shipping_state="cancelled_before_handover")
        record(db, ws, "2", "F2", workflow="delivery_failed", shop="Khác")
        record(db, ws, "3", "F3", workflow="delivery_failed", reason_text="Giao gói hàng thất bại")
        sample = record(db, ws, "4", "R4", refund_only=True)
        db.add(ReturnCaseExtras(case_id=sample.id, workspace_id=ws, refund_manual_group="sample"))
        db.commit()
    sales = [order("1", "CANCELLED", cancellation_initiator="BUYER"), order("2", recipient_address={"province": "Huế"})]
    mock(monkeypatch, lambda req: ok({"orders": sales}))
    rows = client.get(URL, params=DATES, headers=auth).json()["rows"]
    by_case = {r["request"]: r for r in rows}
    assert len(rows) == 4 and by_case["F1"]["kind"] == "cancel" and by_case["F1"]["actor"] == "BUYER"
    assert by_case["F2"]["kind"] == "verify" and by_case["F2"]["province"] is None and not by_case["F2"]["matched"]
    assert by_case["F3"]["kind"] == "failed"
    assert by_case["R4"]["kind"] == "sample_refund" and by_case["R4"]["noReturn"]
