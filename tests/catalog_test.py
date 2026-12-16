import io
import json
import os
from collections import OrderedDict
from urllib.error import HTTPError

import pytest
from fastapi.testclient import TestClient

from backend import off
CODE = "7800159081409"


@pytest.fixture
def client(monkeypatch):
    if os.getenv("TEST_SAMPLE") != "1":
        pytest.skip("Requires isolated Compose sample")
    from backend.main import app, barcode_quota

    monkeypatch.setattr(barcode_quota, "_clients", OrderedDict())
    return TestClient(app)


def test_search_and_coverage(client):
    coverage = client.get("/api/coverage").json()
    assert {row["channel"] for row in coverage} == {"Feria libre", "Supermercado"}
    assert all(row["region_id"] == 13 and row["weeks"] == ["2026-12-07"] for row in coverage)
    for params in [{"region_id": 1}, {"sector": "Sur"}, {"week": "2026-12-14"},
                   {"channel": "Carnicería"}, {"q": "%"}]:
        assert client.get("/api/catalog", params=params).json()["items"] == []
    for params in [{"page": 0}, {"size": 101}, {"region_id": 17}, {"week": "bad"}]:
        assert client.get("/api/catalog", params=params).status_code == 422

    first, second = [client.get("/api/catalog", params={
        "q": "limon", "page": page, "size": 2, "channel": "Feria libre"
    }).json() for page in (1, 2)]
    assert first["total"] == 3
    assert len(first["items"]) == 2 and len(second["items"]) == 1
    items = first["items"] + second["items"]
    assert len({item["id"] for item in items}) == 3
    assert all(len(item["quotes"]) == 1 and item["supermercado_clp"] is None for item in items)
    potato, = client.get("/api/catalog?q=asterix+papa").json()["items"]
    assert potato["amount"] == 1000 and potato["measure"] == "g"
    assert [quote["mean_clp"] for quote in potato["quotes"]] == [1100, 2153]
    for quote in potato["quotes"]:
        assert quote["low"] <= quote["mean_clp"] <= quote["high"]


@pytest.fixture(autouse=True)
def reset_provider():
    off._cache.clear()
    off._requests.clear()


def test_partial_product(client, monkeypatch):
    def fetch(request, timeout):
        assert "/api/v3/product/" + CODE in request.full_url
        assert request.get_header("User-agent") and timeout == 5
        return io.BytesIO(json.dumps({"product": {
            "product_name": "Salsa", "ecoscore_grade": "b",
        }}).encode())

    monkeypatch.setattr(off, "urlopen", fetch)
    response = client.get("/api/products/" + CODE)
    assert response.json() == {"code": CODE, "name": "Salsa", "brands": None,
                               "quantity": None, "nutrition": None, "environment": "B"}
    assert client.get("/api/products/" + CODE).status_code == 200
    assert len(off._requests) == 1
    assert client.get("/api/products/abc").status_code == 422


@pytest.mark.parametrize(("error", "status"), [
    (TimeoutError(), 504), (OSError("offline"), 502),
    (HTTPError("", 404, "", {}, None), 404), (HTTPError("", 429, "", {}, None), 429),
    (HTTPError("", 503, "", {}, None), 502),
])
def test_provider_errors(client, monkeypatch, error, status):
    def fail(*args, **kwargs):
        raise error

    monkeypatch.setattr(off, "urlopen", fail)
    assert client.get("/api/products/0000000000000").status_code == status


def test_unknown_and_rate_limit(client, monkeypatch):
    monkeypatch.setattr(off, "urlopen", lambda *args, **kwargs: io.BytesIO(
        b'{"status":"failure","result":{"id":"product_not_found"}}'))
    now = 0.0
    monkeypatch.setattr(off, "monotonic", lambda: now)
    other = TestClient(client.app, client=("203.0.113.2", 12345))
    for i in range(15):
        caller = client if i < 8 else other
        assert caller.get(f"/api/products/{i:013}").status_code == 404
    response = other.get("/api/products/" + CODE)
    assert response.status_code == 429
    assert response.headers["Retry-After"] == "60"
    assert client.get("/api/products/0000000000000").status_code == 404
    assert len(off._requests) == 15
    now = 60.0
    assert other.get("/api/products/" + CODE).status_code == 404
    assert len(off._requests) == 1
