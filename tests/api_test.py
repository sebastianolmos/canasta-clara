import os

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import text
from sqlalchemy.exc import OperationalError

pytestmark = pytest.mark.skipif(
    os.getenv("TEST_SAMPLE") != "1", reason="Requires isolated Compose sample"
)


@pytest.fixture
def api():
    from backend import main

    return main


def test_database(api):
    with api.engine.connect() as db:
        assert db.scalar(text("SELECT count(*) FROM catalog.products")) == 44
        assert db.scalar(text("SELECT count(*) FROM catalog.prices")) == 88
        assert not db.scalar(text("SELECT has_schema_privilege('catalog', 'CREATE')"))
        for table in ("catalog.products", "catalog.markets", "catalog.prices"):
            assert db.scalar(text("SELECT has_table_privilege(:name, 'SELECT')"), {"name": table})
            assert not db.scalar(text("""
                SELECT has_table_privilege(:name, 'INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER')
            """), {"name": table})


def test_catalog(api):
    client = TestClient(api.app)
    assert client.get("/api/health").json() == {"status": "ok"}
    response = client.get("/api/catalog", headers={"Origin": "http://localhost:5173"})
    assert response.headers["access-control-allow-origin"] == "http://localhost:5173"
    data = response.json()
    assert data["source"] == "ODEPA"
    assert data["sector"] == "Centro"
    assert data["week_start"] == "2026-12-07"
    assert data["week_end"] == "2026-12-11"
    assert len({item["id"] for item in data["items"]}) == len(data["items"]) == 44
    potato = next(p for p in data["items"] if p["description"] == "Papa|Asterix|Primera")
    assert (potato["unit"], potato["feria_clp"], potato["supermercado_clp"]) == (
        "$/kilo", 1100, 2153
    )


def test_cors(api):
    client = TestClient(api.app)
    origin = "http://localhost:5173"
    headers = {"Origin": origin, "Access-Control-Request-Method": "POST",
               "Access-Control-Request-Headers": "content-type"}
    path = "/api/optimizations"
    response = client.options(path, headers=headers)
    assert response.status_code == 200
    assert response.headers["access-control-allow-origin"] == origin

    foreign = {"Origin": "https://example.org"}
    response = client.options(path, headers={**headers, **foreign})
    assert response.status_code == 400
    assert "access-control-allow-origin" not in response.headers
    assert "access-control-allow-origin" not in client.get("/api/health", headers=foreign).headers


def test_invalid_database_url_is_hidden(api):
    from pydantic import ValidationError

    with pytest.raises(ValidationError) as error:
        api.Settings(database_url="invalid://user:private-value@example.org")
    assert "private-value" not in str(error.value)


def test_unavailable(api, monkeypatch):
    def unavailable():
        raise OperationalError(None, None, Exception("private details"))

    monkeypatch.setattr(api.engine, "connect", unavailable)
    for path in ("/api/health", "/api/catalog"):
        response = TestClient(api.app).get(path)
        assert response.status_code == 503
        assert "private details" not in response.text
