import os

import pytest
from fastapi.testclient import TestClient

pytestmark = pytest.mark.skipif(os.getenv("TEST_SAMPLE") != "1", reason="Isolated sample")
URL = "/api/optimizations"


@pytest.fixture
def client():
    from backend.main import app
    return TestClient(app)


@pytest.fixture
def basket():
    lines = [dict(description=name, unit="$/kilo", measure="g", quantity=1000,
                  channel="Supermercado") for name in (
                      "Papa|Asterix|Primera", "Tomate|Larga vida|Primera",
                      "Manzana|Fuji royal|Primera")]
    lines[-1]["allow_fruit_swap"] = True
    return dict(region_id=13, sector="Centro", week="2026-12-07", lines=lines,
                budget_clp=4300, economy=0, environment=100,
                channels=["Feria libre", "Supermercado"])


@pytest.mark.parametrize("budget,total,impact", [
    (4000, None, None), (4050, 4050, 3.41), (4100, 4050, 3.41), (4300, 4250, 2.98),
])
def test_reference(client, basket, budget, total, impact):
    response = client.post(URL, json={**basket, "budget_clp": budget})
    assert response.status_code == 200, response.text
    data = response.json()
    assert data["original"]["total_clp"] == 6779
    assert data["minimum_clp"] == 4050
    assert data["shortfall_clp"] == max(0, 4050 - budget)
    proposal = data["proposal"]
    if not total:
        assert proposal is None and data["savings_clp"] is None
        return
    assert proposal["total_clp"] == total
    assert data["savings_clp"] == 6779 - total
    assert data["comparable_lines"] == 3
    assert proposal["fair_percent"] == 100
    assert proposal["kg_co2e"] == impact
    assert data["avoided_kg_co2e"] == pytest.approx(2.98 - impact)


def test_lock_and_consent(client, basket):
    apple = basket["lines"][-1]
    apple["locked"] = True
    basket["budget_clp"] = 7000
    data = client.post(URL, json=basket).json()
    assert data["minimum_clp"] == 5147
    assert data["proposal"]["lines"][-1] == data["original"]["lines"][-1]
    apple.pop("locked")
    apple.pop("allow_fruit_swap")
    assert client.post(URL, json=basket).json()["minimum_clp"] == 4250


def test_additional_cost(client, basket):
    line = basket["lines"][-1]
    line.update(description="Plátano|Sin especificar|Primera", channel="Feria libre")
    basket["lines"] = [line]
    data = client.post(URL, json=basket).json()
    assert data["extra_clp"] == 200 and data["savings_clp"] == -200
    assert data["savings_percent"] == -13.79


def test_no_factor(client, basket):
    basket["lines"] = basket["lines"][:1]
    basket["lines"][0].update(description="Ajo|Chino|Primera", unit="$/unidad",
                              measure="unit", quantity=1)
    data = client.post(URL, json=basket).json()
    assert data["environment_unavailable"] == [1]
    assert data["proposal"] == data["original"]
    assert data["avoided_kg_co2e"] is None and data["proposal"]["kg_co2e"] is None


@pytest.mark.parametrize("weights,total,fruit,score", [
    ((100, 0, 0), 4050, "Plátano|Sin especificar|Primera", 1_000_000),
    ((0, 100, 0), 4250, "Manzana|Fuji royal|Primera", 1_000_000),
    ((0, 0, 100), 4050, "Plátano|Sin especificar|Primera", 1_000_000),
    ((50, 30, 20), 4250, "Manzana|Fuji royal|Primera", 939_394),
])
def test_profile_weights(client, basket, weights, total, fruit, score):
    basket.update(zip(("economy", "environment", "fair"), weights, strict=True))
    response = client.post(URL, json=basket)
    assert response.status_code == 200, response.text
    proposal = response.json()["proposal"]
    assert proposal["total_clp"] == total
    assert proposal["lines"][-1]["description"] == fruit
    assert proposal["lines"][-1]["score"] == score


def test_balanced_without_factor_and_with_lock(client, basket):
    apple = basket["lines"][-1]
    apple["locked"] = True
    garlic = dict(description="Ajo|Chino|Primera", unit="$/unidad", measure="unit",
                  quantity=1, channel="Supermercado")
    # $2.998 allows both supermarket prices, so the choice reflects the weights.
    basket.update(economy=50, environment=30, fair=20, budget_clp=2998,
                  lines=[apple, garlic])
    response = client.post(URL, json=basket)
    assert response.status_code == 200, response.text
    data = response.json()
    assert data["environment_unavailable"] == [2]
    assert data["original"]["lines"][1]["score"] == 475_135  # 50 × 300 / 451 / 70
    proposal = data["proposal"]
    assert proposal["lines"][0] == data["original"]["lines"][0]
    assert proposal["total_clp"] == 2847
    assert proposal["lines"][1]["channel"] == "Feria libre"
    assert proposal["lines"][1]["impact"] is None
    assert proposal["lines"][1]["score"] == 1_000_000


def test_invalid(client, basket):
    for change in (dict(lines=[]), dict(lines=basket["lines"] * 14), dict(environment=0),
                   dict(budget_clp=-1), dict(region_id=1), dict(channels=["Feria libre"])):
        assert client.post(URL, json={**basket, **change}).status_code == 422
    for change in (dict(quantity=0), dict(quantity=1.5), dict(measure="ml"),
                   dict(description="Marca"), dict(price=50)):
        line = {**basket["lines"][0], **change}
        assert client.post(URL, json={**basket, "lines": [line]}).status_code == 422
