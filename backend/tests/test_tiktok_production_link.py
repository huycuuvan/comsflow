"""One sync feeds both sides: saved order days become production sales, and TikTok's products become SKUs."""
import uuid
from datetime import date, datetime

from sqlalchemy import select, update

from app.core.config import get_settings
from app.models_production import SalesImport, SalesLine, Variant
from app.models_tiktok import TikTokSalesShop
from app.services import production as svc, tiktok_sales, tiktoday as tt
from tests.test_tiktok_queue import FIRST, SECOND, run_job, shop  # noqa: F401  (``shop`` is a fixture)
from tests.test_tiktoday import own_shop

SAVED = "/api/production/sales/tiktok/sync/saved"
CATALOGUE = "/api/production/sales/tiktok/catalogue"


def counts(db_session, auth, shop_id="7"):
    with db_session() as db:
        db.add(TikTokSalesShop(shop_id=shop_id, workspace_id=uuid.UUID(auth["X-Workspace-Id"])))
        db.commit()


def lines(db_session):
    with db_session() as db:
        return sorted((row.sale_date.isoformat(), row.product_code, row.color, row.size, row.qty, row.kind, mode)
                      for row, mode in db.execute(select(SalesLine, SalesImport.mode)
                                                  .join(SalesImport, SalesImport.id == SalesLine.import_id)
                                                  .where(SalesLine.active.is_(True))))


def imports(db_session):
    with db_session() as db:
        return sorted((i.period_start.isoformat(), i.period_end.isoformat(), i.mode) for i in db.scalars(select(SalesImport)))


def test_synced_days_become_sales_once(client, auth, db_session, shop):
    counts(db_session, auth)
    assert run_job(client, auth, db_session)["status"] == "done"
    first = lines(db_session)
    assert [(day, code, size, kind) for day, code, _, size, _, kind, _ in first] == [
        (FIRST, "MIU88", "M", "excluded"), (FIRST, "MIU88", "M", "single"), (SECOND, "MIU88", "M", "single")]
    assert imports(db_session) == [(FIRST, SECOND, "tiktok")]  # days next to each other share one record
    assert client.get("/api/production/sales/report", headers=auth).json()["last_full_day"] == SECOND

    assert run_job(client, auth, db_session, refresh=True)["status"] == "done"
    assert lines(db_session) == first and imports(db_session) == [(FIRST, SECOND, "tiktok")]


def test_a_shop_that_does_not_count_writes_no_sales(client, auth, db_session, shop):
    run_job(client, auth, db_session)
    assert lines(db_session) == [] and imports(db_session) == []


def test_what_a_file_wrote_is_not_counted_twice(client, auth, db_session, shop):
    counts(db_session, auth)
    ws = uuid.UUID(auth["X-Workspace-Id"])
    with db_session() as db:
        upload = SalesImport(workspace_id=ws, filename="don.csv", file_hash="f", period_start=date.fromisoformat(FIRST),
                             period_end=date.fromisoformat(FIRST), exported_at=datetime.now(tt.VN_TZ), mode="replace")
        db.add(upload)
        db.flush()
        for oid in ("101", "102"):  # the file was exported before order 102 was cancelled
            db.add(SalesLine(workspace_id=ws, import_id=upload.id, line_key=svc.digest(f"{oid}|i{oid}"),
                             sale_date=date.fromisoformat(FIRST), product_code="MIU88", product_name="Áo MIU88", color="Đen",
                             size="M", qty=1, kind="single", variation="Đen M", reason="", active=True))
        db.commit()
    run_job(client, auth, db_session)
    found = [(day, kind, mode) for day, _, _, _, _, kind, mode in lines(db_session)]
    assert found == [(FIRST, "excluded", "replace"), (FIRST, "single", "replace"), (SECOND, "single", "tiktok")]


def test_days_saved_earlier_are_written_on_request(client, auth, db_session, shop, make_user):
    run_job(client, auth, db_session)
    counts(db_session, auth)
    keeper = make_user("kho@example.com", "warehouse")
    assert client.post(SAVED, headers=keeper).status_code == 403
    done = client.post(SAVED, headers=auth)
    assert done.is_success, done.text
    assert done.json() == {"new": 3, "changed": 0, "same": 0, "days": 2} and len(lines(db_session)) == 3
    assert client.post(SAVED, headers=auth).json()["new"] == 0


def test_days_apart_are_not_bridged(client, auth, db_session, shop):
    run_job(client, auth, db_session)
    counts(db_session, auth)
    ws = uuid.UUID(auth["X-Workspace-Id"])
    now = datetime.now(tt.VN_TZ)
    with db_session() as db:
        for day in (FIRST, "2025-02-05"):
            tiktok_sales.write_saved_day(db, ws, "7", day, now, None)
        db.commit()
    assert imports(db_session) == [(FIRST, FIRST, "tiktok"), ("2025-02-05", "2025-02-05", "tiktok")]


def test_a_day_still_running_is_not_a_whole_day(client, auth, db_session, shop):
    run_job(client, auth, db_session)
    counts(db_session, auth)
    ws = uuid.UUID(auth["X-Workspace-Id"])
    noon = datetime.fromisoformat(SECOND + "T12:00:00+07:00")
    with db_session() as db:
        tiktok_sales.write_saved_day(db, ws, "7", FIRST, datetime.now(tt.VN_TZ), None)
        tiktok_sales.write_saved_day(db, ws, "7", SECOND, noon, None)
        db.commit()
    assert imports(db_session) == [(FIRST, FIRST, "tiktok"), (SECOND, SECOND, "tiktok")]
    assert client.get("/api/production/sales/report", headers=auth).json()["last_full_day"] == FIRST


def product(pid, title, *skus, status="ACTIVATE"):
    return {"id": pid, "title": title, "status": status,
            "skus": [{"id": f"{pid}-{n}", "seller_sku": "", "sales_attributes": [
                {"name": "Màu sắc", "value_name": color}, {"name": "Kích cỡ", "value_name": size}]}
                     for n, (color, size) in enumerate(skus)]}


def catalogue(monkeypatch, *products):
    monkeypatch.setattr(get_settings(), "tiktoday_api_key", "test-key")
    by_id = {p["id"]: p for p in products}
    monkeypatch.setattr(tt.Client, "all_products",
                        lambda self, shop, status="": [p for p in products if not status or p["status"] == status])
    monkeypatch.setattr(tt.Client, "product", lambda self, shop, pid: by_id[pid])


def variants(db_session):
    with db_session() as db:
        return sorted((v.product_code, v.color, v.size, v.stock) for v in db.scalars(select(Variant)))


def test_products_become_skus_after_a_preview(client, auth, db_session, monkeypatch, make_user):
    own_shop(db_session, auth, "7")
    counts(db_session, auth)
    assert client.post("/api/production/catalogue", headers=auth,
                       json={"mode": "new", "product_code": "MIU88", "colors": ["Đen"], "sizes": ["M"]}).is_success
    with db_session() as db:
        db.execute(update(Variant).values(stock=9))
        db.commit()
    catalogue(monkeypatch,
              product("1", "Áo MIU88", ("Đen", "M"), ("Đen", "L"), ("Đen", "XXL"), ("Trắng", "S")),
              product("2", "Áo không mã", ("Đen", "M")),
              product("3", "Áo MIU90 cũ", ("Đen", "M"), status="SELLER_DEACTIVATED"))
    keeper = make_user("kho@example.com", "warehouse")
    assert client.post(CATALOGUE + "/preview", headers=keeper).status_code == 403
    seen = client.post(CATALOGUE + "/preview", headers=auth)
    assert seen.is_success, seen.text
    body = seen.json()
    assert (body["products"], body["new"], body["existing"], body["no_code"]) == (2, 2, 1, ["Áo không mã"])
    assert body["sizes_skipped"] == {"2XL": 1} and body["codes"] == [{"code": "MIU88", "new": 2, "sold": 0}]
    assert variants(db_session) == [("MIU88", "Đen", "M", 9)]  # a preview writes nothing

    url = f"{CATALOGUE}/{body['id']}/confirm"
    assert client.post(url, headers=auth, json={}).json() == {"created": 2, "replayed": False}
    assert variants(db_session) == [("MIU88", "Trắng", "S", None), ("MIU88", "Đen", "L", None), ("MIU88", "Đen", "M", 9)]
    assert client.post(url, headers=auth, json={}).json() == {"created": 2, "replayed": True}


def test_only_sold_skus_on_request(client, auth, db_session, shop, monkeypatch):
    counts(db_session, auth)
    run_job(client, auth, db_session)
    catalogue(monkeypatch, product("1", "Áo MIU88", ("Đen", "M"), ("Đen", "L")))
    body = client.post(CATALOGUE + "/preview", headers=auth).json()
    assert (body["new"], body["new_sold"]) == (2, 1)
    done = client.post(f"{CATALOGUE}/{body['id']}/confirm", headers=auth, json={"include_unsold": False})
    assert done.json()["created"] == 1 and variants(db_session) == [("MIU88", "Đen", "M", None)]
