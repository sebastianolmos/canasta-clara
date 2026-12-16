import io
import json
import os
from collections import OrderedDict
from datetime import date
from unittest.mock import Mock
from urllib.error import HTTPError

import pytest
from fastapi.testclient import TestClient

from backend import off
from backend.catalog import read_catalog, read_price_series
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

    combined = client.get("/api/catalog", params={"region_id": 0, "q": "papa asterix"}).json()
    assert combined["region"] is None and combined["sector"] is None
    assert combined["total"] == 1 and combined["items"] == [potato]
    assert (potato["region_id"], potato["sector"]) == (13, "Centro")


def test_all_regions_keep_quotes_separate_before_paging():
    connection = Mock()
    week = date(2026, 12, 7)
    product = dict(id=7, description="Papa|Asterix|Primera", category="Tubérculos",
                   unit="$/kilo", measure="g", amount=1000, pack=0, kg_co2e_per_kg=None,
                   week_end=date(2026, 12, 11), low=900, high=2500)
    connection.execute.return_value.mappings.return_value = [
        dict(product, region_id=region_id, region=region, sector=sector, channel=channel, mean_clp=mean)
        for region_id, region, sector, channel, mean in [
            (4, "Coquimbo", "Coquimbo", "Supermercado", 1900),
            (4, "Coquimbo", "La Serena", "Feria libre", 1500),
            (4, "Coquimbo", "La Serena", "Supermercado", 2200),
            (13, "Metropolitana", "Centro", "Feria libre", 1100),
            (13, "Metropolitana", "Centro", "Supermercado", 2153),
            (13, "Metropolitana", "Norte", "Feria libre", 1300),
        ]
    ]
    for page, expected in [(1, (4, "La Serena", 1500, 2200)), (2, (13, "Centro", 1100, 2153))]:
        result = read_catalog(connection, 0, "Centro", week, "", "asterix papa", page, 1)
        assert result.total == 2
        item, = result.items
        assert (item.region_id, item.sector, item.feria_clp, item.supermercado_clp) == expected
    assert read_catalog(connection, 0, "Centro", week, "", "asterix papa", 3, 1).items == []
    assert read_catalog(connection, 0, "Centro", week, "", "limón", 1, 1).total == 0


def test_price_series_keeps_a_gap_between_observations():
    connection = Mock()
    start, end = date(2026, 11, 23), date(2026, 12, 7)
    prior_years = [
        dict(week_start=date.fromisocalendar(year, week, 1),
             week_end=date.fromisocalendar(year, week, 5),
             mean_clp=700 if week <= 3 else 1100)
        for year in (2024, 2025) for week in range(1, 13)
    ]
    connection.execute.return_value.mappings.return_value = prior_years + [
        dict(week_start=end, week_end=date(2026, 12, 11), mean_clp=1300),
        dict(week_start=start, week_end=date(2026, 11, 27), mean_clp=1100),
    ]
    result = read_price_series(connection, 13, "Centro", "Feria libre", "Tubérculos",
                               "Papa|Asterix|Primera", "$/kilo", start, end)
    payload = result.model_dump(mode="json")
    assert payload["source"] == "ODEPA"
    assert payload["weeks"] == [
        {"week_start": "2026-11-23", "observation": {"week_end": "2026-11-27", "mean_clp": 1100}},
        {"week_start": "2026-11-30", "observation": None},
        {"week_start": "2026-12-07", "observation": {"week_end": "2026-12-11", "mean_clp": 1300}},
    ]
    seasonality = payload["seasonality"]
    assert seasonality["status"] == "seasonal_pattern"
    assert seasonality["comparable_weeks"] == 12
    assert seasonality["years"] == [2024, 2025, 2026]
    assert [w["iso_week"] for w in seasonality["cheapest_weeks"]] == [1, 2, 3]


def test_price_series_sample(client):
    potato, = client.get("/api/catalog?q=asterix+papa").json()["items"]
    params = {key: potato[key] for key in ("region_id", "sector", "category", "description", "unit")}
    params.update(channel="Feria libre", start="2026-12-07", end="2026-12-07")
    path = "/api/price-series"
    for channel, mean in [("Feria libre", 1100), ("Supermercado", 2153)]:
        response = client.get(path, params={**params, "channel": channel})
        assert response.status_code == 200
        body = response.json()
        assert body["source"] == "ODEPA"
        assert body["weeks"] == [{
            "week_start": "2026-12-07", "observation": {"week_end": "2026-12-11", "mean_clp": mean},
        }]
        assert body["seasonality"] == {
            "status": "insufficient_data",
            "min_comparable_weeks": 12,
            "min_years_per_week": 2,
            "observations": 1,
            "comparable_weeks": 0,
            "years": [2026],
            "annual_median_clp": None,
            "reference_iso_week": 50,
            "reference_median_clp": None,
            "cheapest_weeks": [],
        }

    for change in [dict(region_id=4), dict(sector="Norte"), dict(channel="Mercado Mayorista"),
                   dict(unit="$/unidad"), dict(category="Otra"), dict(description="Papa")]:
        response = client.get(path, params={**params, **change})
        assert response.status_code == 200
        assert response.json()["weeks"] == [{"week_start": "2026-12-07", "observation": None}]

    response = client.get(path, params={**params, "start": "2025-12-15"})
    assert response.status_code == 200
    weeks = response.json()["weeks"]
    assert len(weeks) == 52 and sum(week["observation"] is not None for week in weeks) == 1
    for change in [dict(region_id=0), dict(start="2025-12-08"), dict(start="2026-12-08"),
                   dict(end="2026-11-30"), dict(channel="")]:
        assert client.get(path, params={**params, **change}).status_code == 422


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
