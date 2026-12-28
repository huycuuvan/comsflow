from app.engines import tiktok_costs as costs
from app.services import tiktoday


def transactions(*items):
    return tiktoday.operating_transactions({"transactions": items})


def test_signed_adjustments_and_other_are_distinct():
    items = {"DEDUCTIONS_INCURRED_BY_SELLER": -15000, "CUSTOMER_SERVICE_COMPENSATION": -5000,
             "PLATFORM_COMPENSATION": 30000, "PLATFORM_PENALTY": -5000, "CHARGE_BACK": -1200,
             "REBATE": 3000, "SAMPLE_SHIPPING_FEE": -2400, "FBT_WAREHOUSE_SERVICE_FEE": -900,
             "COFUNDED_CREATOR_REWARDS": -500, "SELLER_MISSION_REWARD": 5000, "OTHER_ADJUSTMENT": 2000}
    rows, total = transactions(*(dict(type=k, settlement_amount=str(v), adjustment_order_id="87", id=str(i))
                                 for i, (k, v) in enumerate(items.items())))
    assert len({row["adjustmentLabel"] for row in rows}) == len(items)
    assert rows[0]["adjustmentLabel"] == "Bồi thường do khách không hài lòng"
    assert rows[-1]["adjustmentLabel"] == "Điều chỉnh khác"
    assert rows[-1]["transactionId"] == "10"
    result = costs.statement(rows)
    assert result["net"] == total == sum(items.values())
    assert result["platform"] == 0
    review, = result["audit"]["review"]
    assert review["amount"] == 2000 and review["lines"][0]["order"] == "87"


def test_embedded_ads_tax_and_coupon_are_not_deducted_twice():
    rows, total = transactions(
        {"type": "ORDER", "order_id": "1", "settlement_amount": "77500", "revenue_amount": "100000",
         "fee_tax_amount": "-22500", "fee_tax_breakdown": {"fee": {
             "gmv_max_ad_fee_amount": "-10000", "cps_shop_ads_commission_tax_amount": "-1000",
             "gmv_max_coupon_fee": "-1500", "vn_fix_infrastructure_fee": "-3000",
             "buyer_fault_return_shipping_fee": "-2000", "failed_delivery_shipping_fee": "-4500",
             "early_settlement_fee": "-500"}}},
        {"type": "GMV_PAYMENT_FOR_ADS", "settlement_amount": "-2000"})
    result = costs.statement(rows)
    assert total == 75500 and result["net"] == result["settlement"] == 76000
    assert result["ads"] == 13000 and result["platform"] == 11000
    assert len(rows[0]["fees"]) == 4 and len(rows[0]["adsParts"]) == 2
    assert not result["audit"]["review"]


def test_unknown_costs_keep_codes_without_altering_parent_or_silently_cancelling():
    row = {"type": "ORDER", "order_id": "99", "revenue_amount": "1000", "settlement_amount": "850",
           "fee_tax_amount": "-100", "fee_tax_breakdown": {"fee": {"new_fee": "-80"}},
           "shipping_cost_amount": "-50", "shipping_cost_breakdown": {"new_shipping": "-40",
               "supplementary_component": {"some_reference": "200"}}}
    rows, _ = transactions(row, {**row, "fee_tax_breakdown": {"fee": {"new_fee": "80"}}})
    result = costs.statement(rows)
    assert result["net"] == result["settlement"] == 1700
    warnings = {g["name"]: g for g in result["audit"]["review"]}
    assert warnings["Phí và thuế chưa tách"]["amount"] == -200
    assert warnings["Vận chuyển chưa xác định · new_shipping"]["amount"] == -80
    assert warnings["Vận chuyển chưa tách"]["amount"] == -20
    assert len(warnings["Phí chưa xác định · new_fee"]["lines"]) == 2
    assert not any("some_reference" in name for name in warnings)


def test_advance_variants_excluded_and_unrecognized_transaction_blocks():
    rows, total = transactions({"type": "early-payout-release", "settlement_amount": "200"},
                               {"type": "ADVANCE_PAYMENT_FEE", "settlement_amount": "-5"},
                               {"type": "NEW_EVENT", "settlement_amount": "20"})
    assert total == 215 and len(rows) == 1
    assert costs.statement(rows) == {"unknown": ["NEW_EVENT"]}


def test_tax_refund_needs_explicit_evidence_and_period_residual_is_flagged():
    row = {"Tổng doanh thu": 100000, "Phí xử lý đơn": -3000, "Phạt vi phạm chính sách": -1000,
           "Hoàn tiền sau điều chỉnh thuế (TNDN)": 2000, "Số tiền quyết toán ước tính": 97400}
    line, = costs.fee_ledger([row], 1)
    assert line["fees"]["Phí xử lý đơn hàng"] == -3000
    assert line["adjustments"]["Hoàn tiền sau điều chỉnh thuế"] == 2000
    assert line["adjustment"] == 1000
    pending, = costs.audit(costs.period_fees([row], 1), 2600)["review"]
    assert pending["amount"] == -600
    rows, _ = transactions({"type": "OTHER_ADJUSTMENT", "settlement_amount": "2000",
                            "supplementary_component": {"sales_tax_refund_amount": "2000"}})
    assert rows[0]["adjustmentLabel"] == "Điều chỉnh khác"


def test_period_quality_requires_reconciliation(client, auth):
    from tests.test_api import do_import, tiktok_file

    day = "2025-03-02"
    _, save = do_import(client, auth, tiktok_file(day))
    assert save().is_success
    response = client.get("/api/pnl/tiktok", params={"date_from": day, "date_to": day, "automatic_only": True},
                          headers=auth).json()
    assert any(line["needsReview"] for line in response["feeLedger"])
    assert not response["quality"]["ready"]
    assert "chưa xác định" in response["warnings"][0]
