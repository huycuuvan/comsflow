from app.engines.tiktok_product import analyze, _allocate


def line(code, order, gmv=100, day="2026-12-01"):
    return dict(date=day, order=order, sku="S", product=code, family=code, isActive=True,
                lineQty=1, gmv=gmv, settle=gmv * .8, cogs=gmv * .3)


def sample():
    day = dict(date="2026-12-01", source="auto", gmvAfter=360, settleAfter=288, cogsAfter=108,
               adsActual=40, ops=16, orderCount=2)
    report = dict(daily=[day], assumptions={"returnRate": .1}, total=day.copy(),
                  quality=dict(ads_missing=False, cost_warnings=0))
    return report, dict(by_channel={"tiktok": 20}, lines=[], unmatched=[])


def test_shared_order_and_revenue_split():
    report, costs = sample()
    rows = [line("A", "1"), line("A", "1"), line("B", "1"), line("A", "2"),
            {**line("C", "3"), "isActive": False}]
    result = analyze(rows, report, costs)
    a, b = result["products"]
    assert (a["orders"], b["orders"], result["orders"]) == (2, 1, 2)
    assert (a["orderShare"], b["orderShare"]) == (1.5, .5)
    assert (a["revenue"], a["ads"], a["ops"], a["profit"]) == (270, 30, 27, 78)
    assert (b["revenue"], b["ads"], b["ops"], b["profit"]) == (90, 10, 9, 26)
    assert result["trend"][0]["profit"] == 104


def test_manual_replaces_rows_keeps_direct_ads():
    report, costs = sample()
    report["daily"][0]["source"] = "manual"
    p, = analyze([line("A", "1")], report, costs)["products"]
    assert p["manual"] and p["qty"] is None and p["orders"] == 2
    assert p["ads"] == 40 and p["profit"] == 104


def test_incomplete_inputs_never_report_profit():
    for key in ["ads_missing", "cost_warnings", "unmatched"]:
        report, costs = sample()
        if key == "unmatched":
            costs["unmatched"] = [{"channel": "tiktok"}]
        else:
            report["quality"][key] = True
        output = analyze([line("A", "1", 400)], report, costs)
        assert output["products"][0]["profit"] is None
        assert output["trend"][0]["profit"] is None


def test_whole_vnd_and_no_basis():
    assert _allocate(100, [1, 1, 1]) == [34, 33, 33]
    assert _allocate(0, []) == []
    report, costs = sample()
    report["assumptions"]["returnRate"] = 1
    result = analyze([line("A", "1")], report, costs)
    assert result["pending"] and result["products"][0]["profit"] is None


def test_large_input_and_duplicate_order_across_dates():
    report, costs = sample()
    report["daily"].append({**report["daily"][0], "date": "2026-12-02"})
    rows = [line("A", str(i)) for i in range(350)] + [line("B", "1", day="2026-12-02")]
    result = analyze(rows, report, costs)
    assert result["orders"] == 350 == sum(d["orders"] for d in result["trend"])
    assert len(result["products"][0]["lines"]) == 350
    assert sum(p["orderShare"] for p in result["products"]) == 350
