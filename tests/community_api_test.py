import os
from collections import OrderedDict
from datetime import timedelta
from secrets import randbelow

import pytest
from fastapi.testclient import TestClient
from pydantic import ValidationError
from sqlalchemy import text
from sqlalchemy.exc import IntegrityError, ProgrammingError

from backend.community import today_chile

pytestmark = pytest.mark.skipif(
    os.getenv("TEST_SAMPLE") != "1", reason="Requires isolated Compose sample"
)


@pytest.fixture
def api(monkeypatch):
    from backend import main

    for quota in (
        main.catalog_quota,
        main.optimization_quota,
        main.barcode_quota,
        main.report_quota,
    ):
        monkeypatch.setattr(quota, "_clients", OrderedDict())
    return main


@pytest.fixture
def barcode():
    # CI runs this suite again against the same PostgreSQL volume.
    return f"99{randbelow(10**12):012d}"


def test_default_disabled_and_secret_validation(api, monkeypatch):
    default_cfg = api.Settings(
        _env_file=None,
        database_url="postgresql+psycopg://reader:local_reader@db/postgres",
        community_prices_enabled=False,
    )
    assert default_cfg.community_prices_enabled is False

    # Verify the Pydantic class field default itself is False.
    assert api.Settings.model_fields["community_prices_enabled"].default is False

    with pytest.raises(ValidationError) as missing_err:
        api.Settings(
            _env_file=None,
            database_url="postgresql+psycopg://reader:local_reader@db/postgres",
            community_prices_enabled=True,
            community_database_url=None,
            community_hmac_secret="private-short",
        )
    assert "private-short" not in str(missing_err.value)

    monkeypatch.setattr(api.settings, "community_prices_enabled", False)
    client = TestClient(api.app)
    today = today_chile().isoformat()
    response = client.get("/api/products/7800159081409/price-summary")
    assert response.status_code == 503
    assert response.json()["detail"]["code"] == "community_disabled"
    assert client.get("/api/products/7800159081409/prices").status_code == 503
    assert client.post("/api/price-reports", json={
        "barcode": "7800159081409",
        "presentation": "200 g",
        "price_clp": 1990,
        "region_id": 13,
        "commune": "Santiago",
        "observed_on": today,
        "consent": True,
    }).status_code == 503
    assert client.get("/api/health").json() == {"status": "ok"}


def test_permission_isolation_constraints_and_indexes(api):
    # 1. Catalog reader cannot access community schema; official ODEPA catalog remains intact.
    with api.engine.connect() as reader_db:
        assert reader_db.scalar(text("SELECT count(*) FROM catalog.products")) == 44
        assert reader_db.scalar(text("SELECT count(*) FROM catalog.prices")) == 88
        assert not reader_db.scalar(text("SELECT has_schema_privilege('community', 'USAGE')"))
        with pytest.raises(ProgrammingError):
            reader_db.execute(text("SELECT count(*) FROM community.price_reports"))

    # 2. Community role has minimal append+read privileges on community.price_reports and zero on catalog.
    assert api.community_engine is not None
    with api.community_engine.connect() as comm_db:
        assert comm_db.scalar(text("SELECT current_user")) == "community_app"
        assert not comm_db.scalar(text("SELECT has_schema_privilege('catalog', 'USAGE')"))
        assert not comm_db.scalar(text("SELECT has_schema_privilege('community', 'CREATE')"))
        assert comm_db.scalar(
            text("SELECT has_table_privilege('community.price_reports', 'SELECT')")
        )
        assert comm_db.scalar(
            text("SELECT has_table_privilege('community.price_reports', 'INSERT')")
        )
        assert not comm_db.scalar(text("""
            SELECT has_table_privilege(
                'community.price_reports',
                'UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER'
            )
        """))
        indexes = set(comm_db.scalars(text("""
            SELECT indexname FROM pg_indexes
            WHERE schemaname = 'community' AND tablename = 'price_reports'
        """)).all())
        assert {"price_reports_pkey", "price_reports_dedup_idx", "price_reports_lookup_idx"} <= indexes

    # 3. Direct SQL constraints enforce valid barcodes, prices, regions, hashes, and non-future dates.
    valid_hash = "a" * 64
    today = today_chile()
    for bad_params in [
        dict(barcode="123", price=1990, region=13, status="active", obs=today, rhash=valid_hash),
        dict(barcode="7800000000101", price=10, region=13, status="active", obs=today, rhash=valid_hash),
        dict(barcode="7800000000101", price=1990, region=17, status="active", obs=today, rhash=valid_hash),
        dict(barcode="7800000000101", price=1990, region=13, status="other", obs=today, rhash=valid_hash),
        dict(barcode="7800000000101", price=1990, region=13, status="active", obs=today + timedelta(days=5), rhash=valid_hash),
        dict(barcode="7800000000101", price=1990, region=13, status="active", obs=today, rhash="ZZZZ"),
    ]:
        with pytest.raises(IntegrityError):
            with api.community_engine.begin() as comm_db:
                comm_db.execute(
                    text("""
                        INSERT INTO community.price_reports (
                            barcode, presentation, format_key, price_clp, region_id,
                            commune, commune_key, observed_on, status, reporter_hash
                        ) VALUES (
                            :barcode, '200 g', 'g:200', :price, :region,
                            'Santiago', 'santiago', :obs, :status, :rhash
                        )
                    """),
                    bad_params,
                )


def test_voluntary_report_duplicates_validation_and_write_quota(api, barcode, monkeypatch):
    today = today_chile()
    client_a = TestClient(api.app, headers={"Origin": "http://localhost:5173"}, client=("198.51.100.10", 2000))
    client_b = TestClient(api.app, client=("198.51.100.11", 2000))
    invalid_client = TestClient(api.app, client=("198.51.100.12", 2000))

    base = {
        "barcode": barcode,
        "presentation": "200 g",
        "price_clp": 1990,
        "region_id": 13,
        "commune": "Santiago",
        "store_name": "Supermercado Centro",
        "observed_on": today.isoformat(),
        "consent": True,
    }

    # Missing consent and invalid payloads fail with 422 before writing anything.
    assert invalid_client.post("/api/price-reports", json={**base, "consent": False}).status_code == 422
    assert invalid_client.post("/api/price-reports", json={**base, "price_clp": 20}).status_code == 422
    assert invalid_client.post("/api/price-reports", json={
        **base, "observed_on": (today + timedelta(days=1)).isoformat(),
    }).status_code == 422
    assert invalid_client.post("/api/price-reports", json={
        **base, "observed_on": (today - timedelta(days=31)).isoformat(),
    }).status_code == 422
    assert invalid_client.post("/api/price-reports", json={**base, "personal_price": 1500}).status_code == 422

    # First valid submission succeeds (201) without exposing pseudonym or IP.
    created = client_a.post("/api/price-reports", json=base)
    assert created.status_code == 201
    body = created.json()
    assert body["status"] == "recorded"
    assert body["price_clp"] == 1990
    assert "reporter_hash" not in body and "198.51.100.10" not in created.text

    # Equivalent retry from same connection (even with variant spacing/format spelling) returns 409.
    duplicate = client_a.post("/api/price-reports", json={
        **base,
        "presentation": "0,2 kg",
        "commune": " santiago ",
        "store_name": "supermercado centro",
    })
    assert duplicate.status_code == 409

    with api.community_engine.connect() as comm_db:
        count, stored_ip = comm_db.execute(
            text("""
                SELECT count(*), bool_or(reporter_hash LIKE '%198.51%')
                FROM community.price_reports WHERE barcode = :barcode
            """),
            {"barcode": barcode},
        ).one()
        assert count == 1 and stored_ip is False

    # Simulated clock write quota (429 + Retry-After) independent of other clients and catalog reads.
    now = 0.0
    monkeypatch.setattr(api.report_quota, "clock", lambda: now)
    monkeypatch.setattr(api.report_quota, "limit", 2)
    monkeypatch.setattr(api.report_quota, "_clients", OrderedDict())

    assert client_b.post("/api/price-reports", json=base).status_code == 201
    now = 5.0
    assert client_b.post("/api/price-reports", json={
        **base, "observed_on": (today - timedelta(days=1)).isoformat(),
    }).status_code == 201
    limited = client_b.post("/api/price-reports", json={
        **base, "observed_on": (today - timedelta(days=2)).isoformat(),
    })
    assert limited.status_code == 429
    assert limited.headers["Retry-After"] == "55"
    assert client_a.get("/api/catalog").status_code == 200
    assert client_b.get("/api/health").status_code == 200
    now = 60.5
    assert client_b.post("/api/price-reports", json={
        **base, "observed_on": (today - timedelta(days=2)).isoformat(),
    }).status_code == 201


def test_median_summary_and_prices_endpoints(api, barcode):
    today = today_chile()
    prices = [1890, 1990, 1990, 2000, 2090, 2190, 15000]
    presentations = ["200 g", "200g", "200 gr", "0,2 kg", "200 gramos", "200 g", "200 g"]

    reader_client = TestClient(api.app, client=("198.51.100.200", 3000))
    empty = reader_client.get(f"/api/products/{barcode}/price-summary", params={"region_id": 13}).json()
    assert empty["status"] == "no_reports"
    assert empty["formats"] == []

    # First contributor submits an older report ($1.500) and a newer report ($1.890); only $1.890 counts.
    first_caller = TestClient(api.app, client=("198.51.100.30", 3000))
    assert first_caller.post("/api/price-reports", json={
        "barcode": barcode,
        "presentation": "200 g",
        "price_clp": 1500,
        "region_id": 13,
        "commune": "Providencia",
        "store_name": "Supermercado Uno",
        "observed_on": (today - timedelta(days=10)).isoformat(),
        "consent": True,
    }).status_code == 201

    for idx, (price, pres) in enumerate(zip(prices, presentations, strict=True)):
        caller = TestClient(api.app, client=(f"198.51.100.{30 + idx}", 3000))
        store = "Supermercado Uno" if idx < 5 else "Almacén Dos"
        res = caller.post("/api/price-reports", json={
            "barcode": barcode,
            "presentation": pres,
            "price_clp": price,
            "region_id": 13,
            "commune": "Providencia",
            "store_name": store,
            "observed_on": (today - timedelta(days=1)).isoformat(),
            "consent": True,
        })
        assert res.status_code == 201
        if idx == 3:
            partial = reader_client.get(
                f"/api/products/{barcode}/price-summary", params={"region_id": 13}
            ).json()
            assert partial["status"] == "insufficient_sample"
            assert partial["total_reporters_in_region"] == 4
            assert partial["formats"] == []

    # Extreme outlier (> 20x established median $2.000) is rejected with 422.
    outlier_caller = TestClient(api.app, client=("198.51.100.99", 3000))
    assert outlier_caller.post("/api/price-reports", json={
        "barcode": barcode,
        "presentation": "200 g",
        "price_clp": 50000,
        "region_id": 13,
        "commune": "Providencia",
        "observed_on": today.isoformat(),
        "consent": True,
    }).status_code == 422

    summary_res = reader_client.get(
        f"/api/products/{barcode}/price-summary", params={"region_id": 13}
    )
    assert summary_res.status_code == 200
    assert "reporter_hash" not in summary_res.text
    summary = summary_res.json()
    assert summary["status"] == "available"
    assert summary["total_reporters_in_region"] == 7
    fmt, = summary["formats"]
    assert fmt["presentation"] == "200 g"
    assert fmt["reporters"] == 7
    assert fmt["median_clp"] == 2000
    assert (fmt["low_central_clp"], fmt["high_central_clp"]) == (1990, 2190)
    assert [s["name"] for s in fmt["stores"]] == ["Supermercado Uno"]
    assert fmt["stores"][0]["reporters"] == 5
    assert fmt["stores"][0]["median_clp"] == 1990
    assert [c["name"] for c in fmt["communes"]] == ["Providencia"]

    prices_res = reader_client.get(f"/api/products/{barcode}/prices")
    assert prices_res.status_code == 200
    assert "reporter_hash" not in prices_res.text
    overview = prices_res.json()
    assert len(overview["groups"]) == 1
    assert overview["groups"][0]["median_clp"] == 2000
