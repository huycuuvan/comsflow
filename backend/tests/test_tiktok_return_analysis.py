"""Synthetic order histories and customer-return lines, with no calls to a live shop."""
from uuid import UUID

from app.models_returns_v25 import ReturnCaseExtras
from app.services import returns_v25_access
from tests.test_tiktok_order_stats import DAY, DATES, order
from tests.test_tiktok_returns import URL, mock, record
from tests.test_tiktoday import ok, own_shop


def test_product_bases_deduplicate_each_level_and_exclude_cancelled_items(client, auth, db_session, monkeypatch):
    own_shop(db_session, auth, "7", linked=True)
    with db_session() as db:
        ws = UUID(auth["X-Workspace-Id"])
        record(db, ws, "a", "R1", platform_status="REJECTED")
        record(db, ws, "a", "R2", refund_only=True)
        case = record(db, ws, "c", "R3", workflow="delivery_failed")
        db.add(ReturnCaseExtras(case_id=case.id, workspace_id=ws, redelivery_confirmed=True))
        db.commit()

    def line(uid, sku, **kwargs):
        return {"id": uid, "sku_name": sku, "product_name": "Áo MIU68", **kwargs}

    sales = [order("a", line_items=[line("1", "Đen (Dài Tay), L"), line("2", "Đen, M"), line("3", "Cam, M"),
                                    line("4", "Xanh, S", display_status="CANCELLED"), line("5", "Đen, L")]),
             order("b", "IN_TRANSIT", line_items=[line("6", "Cam, M")]),
             order("c", "CANCELLED", line_items=[line("7", "Đen (Cộc Tay), M")])]
    mock(monkeypatch, lambda _: ok({"orders": sales}))
    report = client.get(URL, headers=auth, params=DATES).json()
    totals = {(p["color"], p["size"]): p["delivered"] for p in report["shops"][0]["productBases"]}
    assert totals == {("", ""): 2, ("Đen", ""): 2, ("Cam", ""): 1, ("", "M"): 2, ("", "L"): 1,
                      ("Đen", "L"): 1, ("Đen", "M"): 2, ("Cam", "M"): 1}
    valid = [r for r in report["rows"] if r["inRate"]]
    assert len(valid) == 2 and {r["order"] for r in valid} == {"a"}
    assert all([(i["color"], i["size"]) for i in r["lines"]] == [("Đen", "L")] for r in valid)


def test_buyer_history_identity_and_explicit_refusals(client, auth, db_session, monkeypatch):
    own_shop(db_session, auth, "7", linked=True)
    with db_session() as db:
        ws = UUID(auth["X-Workspace-Id"])
        case = record(db, ws, "a", "R1", refund_only=True)
        db.add(ReturnCaseExtras(case_id=case.id, workspace_id=ws, customer_name="Khách thử"))
        db.commit()
    address = {"name": "Người nhận A", "phone": "PRIVATE_PHONE", "full_address": "PRIVATE_STREET"}

    def failed(oid, uid, reason):
        return order(oid, "CANCELLED", user_id=uid, recipient_address=address, cancel_reason=reason,
                     collection_time=int(DAY.timestamp()))

    sales = [order("a", user_id="opaque_id", recipient_address=address), order("b", user_id="opaque_id"),
             failed("c", "opaque_id", "Khách từ chối nhận hàng"), failed("d", "opaque_id", "Sự cố logistics"),
             failed("e", "different_id", "Không liên lạc được"), failed("f", "***", "Khách từ chối nhận"),
             failed("g", "", "Khách từ chối nhận")]
    mock(monkeypatch, lambda _: ok({"orders": sales}))
    response = client.get(URL, headers=auth, params=DATES)
    assert all(secret not in response.text for secret in ("opaque_id", "different_id", "PRIVATE_PHONE", "PRIVATE_STREET"))
    report = response.json()
    rows = {r["order"]: r for r in report["rows"]}
    assert rows["a"]["customerName"] == "Khách thử" and rows["a"]["recipient"] == "Người nhận A"
    assert rows["a"]["customerRef"] == rows["c"]["customerRef"] != rows["e"]["customerRef"]
    assert "customerRef" not in rows["f"] and "customerRef" not in rows["g"]
    assert rows["c"]["refusal"] and not rows["d"]["refusal"] and not rows["e"]["refusal"]
    history = next(c["history"] for c in report["customers"] if c["ref"] == rows["a"]["customerRef"])
    assert {i["order"] for i in history if i["delivered"]} == {"a", "b"}
    monkeypatch.setattr(returns_v25_access, "can_see_personal", lambda ctx: False)
    hidden = client.get(URL, headers=auth, params=DATES)
    assert not hidden.json()["customers"] and "Người nhận A" not in hidden.text and "Khách thử" not in hidden.text
