"""Photo sources for Finance's TikTok order views. No requests to real shops."""
from base64 import b64decode
from contextlib import nullcontext

from app.services import tiktoday
from tests.test_tiktok_order_stats import DATES, URL, analyze, order
from tests.test_tiktoday import client as transport, ok, own_shop

PNG = b64decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=")


def item(pid, sku, image):
    return {"id": sku, "product_id": pid, "sku_id": sku, "sku_name": "Đen, M", "product_name": "Áo polo",
            "sku_image": image, "seller_sku": ""}


def test_same_title_distinct_ids_and_first_available_sku_image():
    a, b = "https://example.invalid/blue", "https://example.invalid/red"
    rows = [item("10", "101", ""), item("20", "201", b), item("10", "102", a), item("30", "301", "data:text/plain,x")]
    result = analyze([order("1", line_items=rows)])
    assert {p["key"]: p["image"] for p in result["products"]} == {"10": a, "20": b, "30": ""}


def test_shared_photo_lifecycle_preserves_tiktok_and_colour(client, auth, db_session, monkeypatch):
    own_shop(db_session, auth, "7", linked=True)
    sku = dict(item("100", "101", "https://example.invalid/sku.png"), seller_sku="MIU66-M")
    shop = transport(lambda req: ok({"orders": [order("1", line_items=[sku])], "total_count": 1}))
    monkeypatch.setattr(tiktoday, "connect", lambda: nullcontext(shop))
    profiles = "/api/production/profiles"
    code = "MIU66"
    created = client.post("/api/production/catalogue", headers=auth, json={
        "mode": "new", "product_code": code, "colors": ["Đen"], "sizes": ["M"]})
    assert created.status_code == 201

    def product():
        row, = client.get(URL, headers=auth, params=DATES).json()["products"]
        assert row["code"] == code and row["image"] == sku["sku_image"]
        return next(p for p in client.get(profiles, headers=auth).json() if p["product_code"] == code)

    def save(version, **fields):
        data = {"version": str(version), "product_code": code, **fields}
        return client.post(profiles, headers=auth, data=data, files={"image": ("sku.png", PNG, "image/png")})

    assert not product()["image_url"]
    assert save(0, color="Đen").is_success
    assert save(0, set_goods_type="true", goods_type="Trơn").is_success
    before = product()
    assert client.get("/api" + before["image_url"], headers=auth).content == PNG
    assert save(0).status_code == 409
    assert save(before["version"]).is_success
    replaced = product()
    assert replaced["version"] == before["version"] + 1
    assert client.post(profiles, headers=auth, data={"product_code": code, "version": replaced["version"],
                                                     "remove_image": "true"}).is_success
    after = product()
    assert not after["image_url"] and after["goods_type"] == "Trơn"
    assert after["colors"][0]["image_url"] == before["colors"][0]["image_url"]
