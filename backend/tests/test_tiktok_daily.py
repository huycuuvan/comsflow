"""Figures kept per day must be the figures worked out from every order: same numbers, whatever the orders do."""
import uuid

from sqlalchemy import func, select

from app.engines import tiktok_fees
from app.models_tiktok import TikTokDaily
from app.services import finance, finance_tiktok_daily, finance_tiktok_detail
from tests.test_tiktok_queue import FIRST, LATER, SECOND, order, paid, period, run_job, shop  # noqa: F401

PERIOD = (FIRST, SECOND)


def mixed(shop):
    """Two days with settled, waiting, cancelled, refunded, multi-item and unpaid orders, and an unmatched one."""
    two = order("110", SECOND)
    two["line_items"] = [{**two["line_items"][0], "id": "a", "sale_price": "60"},
                         {**two["line_items"][0], "id": "b", "product_name": "Áo MIU99", "sale_price": "40"}]
    shop.orders += [order("104", FIRST), order("105", FIRST), two, order("111", SECOND, "UNPAID"),
                    order("112", SECOND, "AWAITING_SHIPMENT")]
    refund = {**paid("t5", "105", "-30"), "revenue_amount": "0", "fee_tax_amount": "-30",
              "fee_tax_breakdown": {"fee": {"transaction_fee_amount": "-30"}}}
    odd = {**paid("t6", "110", "70"), "fee_tax_amount": "-30",
           "fee_tax_breakdown": {"fee": {"transaction_fee_amount": "-20", "platform_commission_amount": "-10"}}}
    shop.bills["33"], shop.paid["33"] = (SECOND, [paid("t4", "104"), refund]), {}
    shop.bills["34"], shop.paid["34"] = (LATER, [odd]), {}


def both(db_session, auth):
    """(report worked out from every order, report added up from the kept days)."""
    ws = uuid.UUID(auth["X-Workspace-Id"])
    with db_session() as db:
        full = finance.tiktok_report(db, ws, *PERIOD, automatic_only=True, fee_detail=True)
        full["feeSections"] = tiktok_fees.finalize([tiktok_fees.summarize(tiktok_fees.day_lines(full.pop("feeLedger")))])
        for product in full["productAnalysis"]["products"]:
            del product["lines"]
        finance_tiktok_daily.prepare(db, ws, *PERIOD)
        kept = finance.tiktok_report(db, ws, *PERIOD, automatic_only=True, fee_detail=True, compact=True)
    return full, kept


def same(full, kept):
    for name in ("total", "daily", "warnings", "missing_days", "feeSections", "api", "quality"):
        assert kept[name] == full[name], name
    a, b = full["productAnalysis"], kept["productAnalysis"]
    assert b["trend"] == a["trend"] and (b["orders"], b["ready"]) == (a["orders"], a["ready"])
    for x, y in zip(a["products"], b["products"], strict=True):
        assert abs(x.pop("orderShare") - y.pop("orderShare")) < 1e-9 and x == y, x["code"]


def test_kept_days_give_the_same_report(client, auth, db_session, shop):
    mixed(shop)
    client.put("/api/costs/unit", headers=auth, json={"key": "MIU88", "cost": 30})
    run_job(client, auth, db_session)
    full, kept = both(db_session, auth)
    assert full["total"]["gmv"] > 0 and full["feeSections"]["regular"] and len(full["productAnalysis"]["products"]) == 2
    same(full, kept)


def test_new_data_or_a_new_price_is_seen_at_once(client, auth, db_session, shop):
    late = shop.bills.pop("32")  # the second day's order is not paid yet
    run_job(client, auth, db_session)

    def quick():
        return client.get("/api/pnl/tiktok", headers=auth, params=period(automatic_only=True, compact=True)).json()

    before = quick()
    with db_session() as db:
        assert db.scalar(select(func.count()).select_from(TikTokDaily).where(TikTokDaily.kind == "day")) == 2
    client.put("/api/costs/unit", headers=auth, json={"key": "MIU88", "cost": 30})
    priced = quick()
    assert before["total"]["cogs"] == 0 and priced["total"]["cogs"] == 30
    # A statement issued after the period pays an order placed in it: that day is worked out again.
    shop.bills["32"] = late
    run_job(client, auth, db_session, refresh=True)
    after = quick()
    assert (after["total"]["settle"], after["total"]["cogs"]) == (priced["total"]["settle"] + 80, 60)
    same(*both(db_session, auth))


def test_drawer_lines_from_kept_days_match(client, auth, db_session, shop):
    mixed(shop)
    run_job(client, auth, db_session)
    ws = uuid.UUID(auth["X-Workspace-Id"])
    with db_session() as db:
        finance_tiktok_daily.prepare(db, ws, *PERIOD)
        full = finance.tiktok_report(db, ws, *PERIOD, automatic_only=True, fee_detail=True)
        day = tiktok_fees.day_lines(full["feeLedger"])
        for group, names in day["lines"].items():
            for name, lines in names.items():
                found = finance_tiktok_detail.fee_lines(db, ws, *PERIOD, group, name, size=200)
                assert (found["total"], found["amount"]) == (len(lines), sum(x[3] for x in lines)), (group, name)
        for product in full["productAnalysis"]["products"]:
            expected = finance_tiktok_detail.summarize_product(product["lines"], size=200)
            assert finance_tiktok_detail.product_lines(db, ws, *PERIOD, product["code"], size=200) == expected


def test_prebuild_prepares_synced_days_once(client, auth, db_session, shop, monkeypatch):
    run_job(client, auth, db_session)
    monkeypatch.setattr(finance_tiktok_daily, "PREBUILD_DAYS", 100_000)
    built = []
    real = finance_tiktok_daily.tiktok_daily.build
    monkeypatch.setattr(finance_tiktok_daily.tiktok_daily, "build", lambda *a: built.append(1) or real(*a))
    with db_session() as db:
        assert finance_tiktok_daily.prebuild(db) == 2 and len(built) == 2
        finance_tiktok_daily.prebuild(db)
    assert len(built) == 2
