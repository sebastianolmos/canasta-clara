import os
from collections import OrderedDict

import pytest
from fastapi import Request
from fastapi.testclient import TestClient

from backend.quotas import Quota, client_key


def test_window_and_capacity():
    now = 0.0
    quota = Quota(2, capacity=2, clock=lambda: now)
    assert quota.retry_after("a") is None
    now = 1.25
    assert quota.retry_after("a") is None
    now = 3.5
    assert quota.retry_after("b") is None
    assert quota.retry_after("a") == 57
    for i in range(100):
        assert quota.retry_after(str(i)) == 58
    assert list(quota._clients) == ["a", "b"]
    assert sum(map(len, quota._clients.values())) == 3
    now = 60.0
    assert quota.retry_after("a") is None
    assert quota.retry_after("a") == 2
    now = 63.5
    assert quota.retry_after("c") is None
    assert list(quota._clients) == ["a", "c"]


@pytest.mark.parametrize(("render", "headers", "expected"), [
    (False, [(b"cf-connecting-ip", b"198.51.100.2")], "192.0.2.1"),
    (True, [(b"x-forwarded-for", b"198.51.100.2")], "192.0.2.1"),
    (True, [(b"cf-connecting-ip", b"::ffff:198.51.100.2"),
            (b"x-forwarded-for", b"198.51.100.3")], "198.51.100.2"),
    (True, [(b"cf-connecting-ip", b"2001:0db8::0001")], "2001:db8::1"),
    (True, [(b"cf-connecting-ip", b"198.51.100.2, 198.51.100.3")], "192.0.2.1"),
    (True, [(b"cf-connecting-ip", b"198.51.100.2"),
            (b"cf-connecting-ip", b"198.51.100.3")], "192.0.2.1"),
])
def test_client_key(render, headers, expected):
    request = Request({"type": "http", "client": ("192.0.2.1", 1234), "headers": headers})
    assert client_key(request, render) == expected


@pytest.mark.skipif(os.getenv("TEST_SAMPLE") != "1", reason="Isolated Compose sample")
def test_operation_quotas(monkeypatch):
    from backend import main
    from backend.off import Label

    now = 0.0
    for quota in (main.catalog_quota, main.optimization_quota, main.barcode_quota):
        monkeypatch.setattr(quota, "clock", lambda: now)
        monkeypatch.setattr(quota, "limit", 2)
        monkeypatch.setattr(quota, "_clients", OrderedDict())
    monkeypatch.setattr(main, "lookup", lambda code, _: Label(
        code=code, name="Salsa", brands=None, quantity=None, nutrition=None, environment=None,
    ))
    origin = "http://localhost:5173"
    client = TestClient(main.app, headers={"Origin": origin}, client=("192.0.2.10", 1024))
    other = TestClient(main.app, client=("192.0.2.11", 1024))
    basket = dict(region_id=13, sector="Centro", week="2026-12-07", budget_clp=1100,
                  economy=100, channels=["Feria libre", "Supermercado"], lines=[
                      dict(description="Papa|Asterix|Primera", unit="$/kilo", measure="g",
                           quantity=1000, channel="Supermercado"),
                  ])
    catalog, coverage = "/api/catalog", "/api/coverage"
    products, optimizations = "/api/products", "/api/optimizations"
    assert client.get(coverage).status_code == 200
    assert client.get(catalog).status_code == 200
    now = 1.25
    limited = client.get("/api/price-series", headers={"CF-Connecting-IP": "192.0.2.11"})
    assert limited.status_code == 429
    assert limited.headers["Retry-After"] == "59"
    assert limited.headers["Access-Control-Allow-Origin"] == origin
    assert limited.headers["Access-Control-Expose-Headers"] == "Retry-After"
    assert other.get(coverage).status_code == 200
    for _ in range(2):
        assert client.post(optimizations, json=basket).status_code == 200
        assert client.get(f"{products}/7800159081409").status_code == 200
    assert client.post(optimizations, json=basket).status_code == 429
    assert client.get(f"{products}/0000000000000").status_code == 429
    assert client.get("/api/health").json() == {"status": "ok"}
    now = 60.0
    assert client.get(catalog).status_code == 200
    assert client.post(optimizations, json=basket).status_code == 429
    now = 61.25
    assert client.post(optimizations, json=basket).status_code == 200
    assert client.get(f"{products}/7800159081409").status_code == 200
