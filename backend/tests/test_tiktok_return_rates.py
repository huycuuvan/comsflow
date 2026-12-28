"""Outcome denominators are based on distinct orders placed, never on request counts."""
from datetime import timedelta
from uuid import UUID

from app.models_returns_v25 import ReturnCaseExtras
from tests.test_tiktok_order_stats import DAY, DATES, order
from tests.test_tiktok_returns import URL, mock, record
from tests.test_tiktoday import ok, own_shop


def test_denied_and_multiple_after_delivery_requests(client, auth, db_session, monkeypatch):
    own_shop(db_session, auth, "7", linked=True)
    ws = UUID(auth["X-Workspace-Id"])
    later = DAY + timedelta(hours=3)
    with db_session() as db:
        record(db, ws, "a", "rejected", requested_at=later, refund_only=True, platform_status="REJECTED",
               refund_amount=50000, refund_paid=True)
        record(db, ws, "b", "paid", requested_at=later, order_amount=90000, refund_amount=10000, refund_paid=True)
        record(db, ws, "b", "duplicate", requested_at=later)
        record(db, ws, "c", "before")
        record(db, ws, "d", "in-transit")
        record(db, ws, "e", "withdrawn", source_cancelled=True)
        sample = record(db, ws, "f", "sample", refund_only=True)
        db.add(ReturnCaseExtras(case_id=sample.id, workspace_id=ws, refund_manual_group="sample"))
        db.commit()
    delivered = int(DAY.timestamp()) + 3600
    sales = [order("a", "DELIVERED", delivery_time=delivered), order("b"), order("c", delivery_time=delivered),
             order("d", "IN_TRANSIT"), order("e"), order("f"), order("g", "UNPAID")]
    mock(monkeypatch, lambda _: ok({"orders": sales}))
    report = client.get(URL, headers=auth, params=DATES).json()
    totals = report["shops"][0]["totals"]
    rows = {r["request"]: r for r in report["rows"]}
    assert rows["rejected"]["rejected"] and not rows["rejected"]["paid"]
    assert rows["paid"]["partial"] and rows["paid"]["paid"]
    assert {key for key, r in rows.items() if r["inRate"]} == {"rejected", "paid", "duplicate"}
    assert len({r["order"] for r in rows.values() if r["inRate"]}) == 2
    assert totals["delivered"] == totals["resolved"] == {DATES["date_from"]: 5}
    assert totals["day"] == {DATES["date_from"]: 7}


def test_handover_final_outcomes_and_partial_cancellation(client, auth, db_session, monkeypatch):
    own_shop(db_session, auth, "7", linked=True)
    ws = UUID(auth["X-Workspace-Id"])
    with db_session() as db:
        record(db, ws, "a", "F1", workflow="delivery_failed", obligation="required")
        record(db, ws, "a", "F2", workflow="delivery_failed", obligation="required")
        case = record(db, ws, "b", "retry", workflow="delivery_failed")
        db.add(ReturnCaseExtras(case_id=case.id, workspace_id=ws, redelivery_confirmed=True))
        record(db, ws, "c", "pre", workflow="delivery_failed", shipping_state="cancelled_before_handover")
        db.commit()
    sales = [order("a", "CANCELLED"), order("b", "CANCELLED"), order("c", "CANCELLED"),
             order("d", "CANCELLED", collection_time=int(DAY.timestamp()), cancellation_initiator="BUYER"),
             order("e", "CANCELLED", cancellation_initiator="BUYER", cancel_reason="Sai địa chỉ",
                   cancel_time=int(DAY.timestamp()) + 10, collection_time=int(DAY.timestamp()) + 200),
             order("f", "IN_TRANSIT"),
             order("g", "DELIVERED"), order("h", "CANCELLED")]
    sales[6]["line_items"].append({"id": "x", "display_status": "CANCELLED"})
    reasons = ["Khách từ chối nhận hàng", "Không liên lạc được với khách", "Sự cố logistics", "Khách bom hàng"]
    sales += [order(str(i), "CANCELLED", cancel_reason=value) for i, value in enumerate(reasons)]
    mock(monkeypatch, lambda _: ok({"orders": sales}))
    report = client.get(URL, headers=auth, params=DATES).json()
    totals = report["shops"][0]["totals"]
    rows = report["rows"]
    assert {r["order"] for r in rows if r["kind"] == "failed" and r["inRate"]} == {"a", "d", "0", "1", "2", "3"}
    assert {r["order"] for r in rows if r["kind"] == "cancel" and r["inRate"]} == {"c", "e"}
    assert {r["order"] for r in rows if not r["inRate"]} == {"b", "g", "h"}
    assert totals["delivered"] == {DATES["date_from"]: 2}
    assert totals["resolved"] == {DATES["date_from"]: 8}
    assert totals["day"] == {DATES["date_from"]: 12}
