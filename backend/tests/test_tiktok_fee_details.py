from app.engines import tiktok_costs as costs
from app.services import tiktoday
from tests.test_api import do_import, tiktok_file


def test_components_do_not_change_settlement_or_double_count_parents():
    source = {"Tổng doanh thu": 100000, "Số tiền quyết toán ước tính": 98700,
              "Phí giao dịch": -3000, "Hoa hồng liên kết": -2000,
              "Hoa hồng liên kết trước thuế TNCN": -2000, "Hoa hồng liên kết Quảng cáo cửa hàng": -1000,
              "Hoa hồng của đối tác liên kết": -3000, "Hoa hồng quảng cáo của cửa hàng của Đối tác liên kết": -1000,
              "Phí vận chuyển của người bán": -3000, "Phí vận chuyển thực tế": -10000,
              "Chiết khấu phí vận chuyển của nền tảng": 6000, "Chi phí vận chuyển của khách hàng": 1000,
              "Số tiền điều chỉnh": 12000, "Bồi thường do không hài lòng": 2000,
              "Giải ngân Quyết toán sớm": 20000, "Thu hồi Quyết toán sớm": -10000, "Phí nhận tiền trước": -300}
    assert costs.operating_payload(source)["Số tiền quyết toán ước tính"] == 89000
    assert source["Số tiền quyết toán ước tính"] == 98700
    row, = costs.fee_ledger([source], .9)
    assert row["shipping"] == sum(row["shippingParts"].values()) == -2700
    assert row["adjustment"] == sum(row["adjustments"].values()) == 1800
    assert len(row["fees"]) == 5 and sum(row["fees"].values()) == -9000
    assert row["revenue"] + row["shipping"] + row["adjustment"] + sum(row["fees"].values()) == 80100


def test_statement_operating_totals_keep_only_business_activity():
    txn = {"type": "ORDER", "revenue_amount": "1000", "settlement_amount": "830", "fee_tax_amount": "-120",
           "shipping_cost_amount": "-50", "shipping_cost_breakdown": {"actual_shipping_fee_amount": "-100",
               "shipping_fee_discount_amount": "30", "customer_paid_shipping_fee_amount": "20",
               "supplementary_component": {"refunded_customer_shipping_fee_amount": "5", "customer_shipping_fee": "25"}},
           "fee_tax_breakdown": {"fee": {"affiliate_commission_amount": "-40", "affiliate_commission_amount_before_pit": "-40",
               "affiliate_ads_commission_amount": "-20", "affiliate_partner_commission_amount": "-30",
               "tap_shop_ads_commission": "-10", "early_settlement_fee": "-20"}}}
    rows, total = tiktoday.operating_transactions({"transactions": [
        txn, {"type": "LOGISTICS_REIMBURSEMENT", "adjustment_order_id": "99", "settlement_amount": "50"},
        {"type": "EARLY_SETTLEMENT_DISBURSEMENT", "settlement_amount": "495", "fee_tax_amount": "-5"},
        {"type": "EARLY_SETTLEMENT_RECOVERY", "settlement_amount": "-400"},
        {"type": "EARLY_SETTLEMENT_FEE", "settlement_amount": "-10"},
        {"type": "GMV_PAYMENT_FOR_ADS", "settlement_amount": "-80"}]})
    assert total == 885 and len(rows) == 3
    assert len(rows[0]["fees"]) == 4 and sum(rows[0]["shippingParts"].values()) == -50
    assert rows[1]["order_id"] == "99"
    result = costs.statement(rows)
    assert result["platform"] == 150 and result["ads"] == 80
    assert result["net"] == result["settlement"] == 820


def test_quick_period_fees_reconcile(client, auth):
    _, save = do_import(client, auth, tiktok_file("2025-01-01"))
    assert save().is_success
    data = client.get("/api/pnl/tiktok", params=dict(date_from="2025-01-01", date_to="2025-01-01",
                                                     automatic_only=True), headers=auth).json()
    lines = data["feeLedger"]
    assert lines
    delta = sum(sum(row["fees"].values()) + row["shipping"] + row["adjustment"] for row in lines)
    assert abs(delta - (data["total"]["settleAfter"] - data["total"]["gmvAfter"])) <= len(lines)


def test_rounding_does_not_create_unidentified_fees():
    row = {"Tổng doanh thu": 5000, "Số tiền quyết toán ước tính": 3999, "Phí giao dịch": -501,
           "Phí vận chuyển thực tế": -1500, "Chi phí vận chuyển của khách hàng": 1000}
    entries = list(costs.fee_ledger([row] * 100, .955))
    assert all(set(line["fees"]) == {"Phí giao dịch"} for line in entries)
    assert sum(line["shipping"] for line in entries) == -47750
    assert sum(line["fees"]["Phí giao dịch"] for line in entries) == round(-50100 * .955)


def test_statement_detail_excludes_advances_but_reconciles_source(client, auth, db_session, monkeypatch):
    from tests.test_tiktoday import client as fake_client, ok, own_shop

    own_shop(db_session, auth, "7")
    payload = {"transactions": [
        {"type": "ORDER", "order_id": "42", "revenue_amount": "1000", "fee_tax_amount": "-100",
         "fee_tax_breakdown": {"fee": {"affiliate_commission_amount": "-100"}}, "settlement_amount": "900"},
        {"type": "EARLY_SETTLEMENT_DISBURSEMENT", "settlement_amount": "500"},
        {"type": "EARLY_SETTLEMENT_FEE", "settlement_amount": "-10"},
        {"type": "LOGISTICS_REIMBURSEMENT", "settlement_amount": "50", "adjustment_order_id": "42"}]}
    mock = fake_client(lambda request: ok(payload))
    monkeypatch.setattr(tiktoday, "Client", lambda *args: mock)
    path = "/api/pnl/tiktok/costs/statements/31?shop_id=7"
    detail = client.get(path + "&detail=true", headers=auth).json()
    audit = client.get(path, headers=auth).json()
    mock._http.close()
    assert detail["sourceTotal"] == audit["sourceTotal"] == 1440
    assert [r["type"] for r in detail["transactions"]] == ["ORDER", "LOGISTICS_REIMBURSEMENT"]
    assert audit["settlement"] == audit["net"] == 950
    assert audit["platform"] == 100
