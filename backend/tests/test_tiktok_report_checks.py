"""Synthetic delivery, product and ad-source checks. No live shop access."""
from types import SimpleNamespace

from app.engines import tiktok_returns as returns
from app.services import finance
from tests.test_tiktok_order_stats import DAY, order

DATE = DAY.date().isoformat()
TIME = int(DAY.timestamp())


def report(orders, cases=()):
    shop = returns.order_data(orders, {}, {c["order"] for c in cases}, DATE, DATE, "placed", personal=True)
    return returns.combine([dict(shop, id="1", name="Shop", ok=True)], cases, DATE, DATE, "placed")["rows"]


def test_refusal_requires_explicit_buyer_and_recall_is_unverified():
    reasons = ["Đơn vị vận chuyển từ chối nhận hàng", "Người bán từ chối nhận hàng",
               "Khách hàng từ chối nhận", "BUYER_REFUSED_DELIVERY", "Shop thu hồi kiện",
               "Seller recalled parcel", "Sự cố logistics", "Không liên hệ được với khách"]
    rows = report([order(str(i), "CANCELLED", user_id="same", cancel_reason=r, collection_time=TIME,
                         cancel_time=TIME + 30, cancellation_initiator="SYSTEM") for i, r in enumerate(reasons)])
    assert {r["order"] for r in rows if r["refusal"]} == {"2", "3"}
    assert {r["order"] for r in rows if r["kind"] == "verify"} == {"4", "5"}
    assert all(not r["inRate"] for r in rows if r["kind"] == "verify")


def refund(oid, label):
    return dict(shop="1", order=oid, placed=DATE, event=DATE, kind="regular_refund", partial=False,
                request=oid, requestedTime=TIME + 60, withdrawn=False, rejected=True, reason="", carrier="",
                lines=[dict(code="MIU68", sku=label, seller="BASE", image="", name="")])


def test_timestamps_and_conflicting_variants():
    line = dict(product_name="Áo MIU68", sku_name="Đen, M", seller_sku="BASE")
    sales = [order(k, "DELIVERED", delivery_time=t, line_items=[line])
             for k, t in [("missing", 0), ("before", TIME + 100), ("after", TIME + 30)]]
    rows = {r["order"]: r for r in report(sales, [refund("missing", "Đen, M"), refund("before", "Đen, M"),
                                                   refund("after", "Đỏ, L")])}
    assert rows["missing"]["rateIssue"]
    assert not rows["before"]["inRate"]
    assert rows["after"]["inRate"] and not rows["after"].get("rateIssue")
    assert rows["missing"]["lines"][0]["variantMatched"]
    item = rows["after"]["lines"][0]
    assert item["codeMatched"] and not item["variantMatched"]
    assert item["sku"] == "Đỏ, L" and item["soldSku"] == "Đen, M"


def test_ads_combined_needs_both_streams_and_zero_is_valid(monkeypatch):
    def fact(start, spend):
        return SimpleNamespace(payload={"periodStart": start, "periodEnd": start, "spend": spend})

    data = {"campaignRows": [fact(DATE, 100)], "tiktokLiveRows": []}
    monkeypatch.setattr(finance, "_facts", lambda db, ws, kind: data[kind])

    def pool(source):
        return finance.tiktok_ads_pool(None, None, DATE, DATE, source)

    assert pool("imported")["covered_days"] == []
    assert pool("video")["covered_days"] == [DATE]
    assert pool("auto")["covered_days"] == [DATE]
    data["tiktokLiveRows"].append(fact("2025-01-01", 100))
    assert pool("auto")["covered_days"] == []
    data["tiktokLiveRows"].append(fact(DATE, 0))
    assert pool("imported")["covered_days"] == [DATE]
    assert pool("imported")["pool"] == 100
    data["campaignRows"].clear()
    assert pool("imported")["covered_days"] == []
    assert pool("live")["covered_days"] == [DATE]
