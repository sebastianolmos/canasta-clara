import os
from collections import OrderedDict

import pytest
from fastapi.testclient import TestClient

pytestmark = pytest.mark.skipif(os.getenv("TEST_SAMPLE") != "1", reason="Isolated sample")
URL = "/api/optimizations"


@pytest.fixture
def client(monkeypatch):
    from backend.main import app, optimization_quota

    monkeypatch.setattr(optimization_quota, "_clients", OrderedDict())
    with TestClient(app, client=("192.0.2.20", 1024)) as test_client:
        yield test_client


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
    garlic, = data["alternatives"][0]
    assert garlic["delta_kg_co2e"] is None
    assert "falta de factores ambientales" in garlic["reasons"][0]


def test_rank_and_budget_effect(client, basket):
    basket["budget_clp"] = 4100
    data = client.post(URL, json=basket).json()
    apple = data["alternatives"][2][0]
    assert apple["option"]["description"] == "Manzana|Fuji royal|Primera"
    assert apple["option"]["channel"] == "Feria libre"
    assert apple["reasons"] == ["Menor huella estimada de la línea."]
    assert apple["delta_clp"] == -897
    assert float(apple["delta_kg_co2e"]) == 0
    assert apple["balance_if_only_change_clp"] == 4100 - (6779 - 897)
    assert apple["minimum_with_option_clp"] == 4250
    assert data["proposal"]["lines"][2]["description"].startswith("Plátano|")

    basket["budget_clp"] = 4000
    data = client.post(URL, json=basket).json()
    assert data["proposal"] is None and data["shortfall_clp"] == 50
    assert len(data["alternatives"][2]) == 4


def test_choice_recalculates_with_original_and_rank_intact(client, basket):
    basket["budget_clp"] = 4100
    before = client.post(URL, json=basket).json()
    basket["choice"] = dict(line=3, description="Manzana|Fuji royal|Primera", channel="Feria libre")
    data = client.post(URL, json=basket).json()
    assert data["original"] == before["original"] and data["alternatives"] == before["alternatives"]
    assert data["proposal"] is None and data["minimum_clp"] == 4250 and data["shortfall_clp"] == 150

    basket["budget_clp"] = 4300
    basket["choice"]["description"] = "Plátano|Sin especificar|Primera"
    data = client.post(URL, json=basket).json()
    assert data["original"]["total_clp"] == 6779
    assert data["proposal"]["total_clp"] == 4050
    assert data["proposal"]["lines"][2]["description"] == basket["choice"]["description"]
    assert data["avoided_kg_co2e"] == -0.43


def test_rank_and_choice_respect_line_permissions(client, basket):
    apple = basket["lines"][2]
    apple["allow_fruit_swap"] = False
    data = client.post(URL, json=basket).json()
    assert all(o["option"]["description"] == apple["description"] for o in data["alternatives"][2])
    choice = dict(line=3, description="Plátano|Sin especificar|Primera", channel="Feria libre")
    assert client.post(URL, json={**basket, "choice": choice}).status_code == 422

    apple.update(locked=True, allow_fruit_swap=True)
    data = client.post(URL, json=basket).json()
    locked, = data["alternatives"][2]
    assert locked["option"] == data["original"]["lines"][2]
    assert locked["reasons"] == ["Producto y canal fijados en tu lista."]
    choice["description"] = apple["description"]
    assert client.post(URL, json={**basket, "choice": choice}).status_code == 422
    assert client.post(URL, json={**basket, "choice": {**choice, "line": 4}}).status_code == 422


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


@pytest.mark.parametrize("case", ["reference", "locked", "missing", "infeasible", "tie"])
def test_profiles_share_candidates(client, basket, case, monkeypatch):
    from backend import optimizations

    if case == "locked":
        basket["lines"][-1]["locked"] = True
    if case == "missing":
        basket["lines"][0].update(description="Ajo|Chino|Primera", unit="$/unidad",
                                  measure="unit", quantity=1)
    if case == "infeasible":
        basket["budget_clp"] = 4000
    if case == "tie":
        basket["lines"] = basket["lines"][:1] * 2
        basket["budget_clp"] = 7000

    calls = []
    prepare = optimizations.prepare

    def counted(*args):
        calls.append(1)
        return prepare(*args)

    monkeypatch.setattr(optimizations, "prepare", counted)
    results = client.post(URL + "/profiles", json=basket).json()
    assert len(calls) == 1
    assert len(results) == 4
    for name, (economy, environment, fair) in optimizations.PROFILES.items():
        basket.update(economy=economy, environment=environment, fair=fair)
        assert results[name] == client.post(URL, json=basket).json()
    if case == "reference":
        for name, total, impact in [("Menor precio", 4050, 3.41), ("Equilibrado", 4250, 2.98),
                                    ("Menor huella", 4250, 2.98)]:
            assert results[name]["proposal"]["total_clp"] == total
            assert results[name]["proposal"]["kg_co2e"] == impact



def test_explicit_variety_and_demo(client, basket):
    source = basket["lines"][-1]
    target = "Manzana|Granny Smith|Primera"
    params = {k: basket[k] for k in ("region_id", "sector", "week", "channels")}
    rules = client.get("/api/substitutions", params=params).json()
    assert not rules[source["description"]][target]["legacy"]
    assert "Tomate|Larga vida|Primera" not in rules

    def names():
        options = client.post(URL, json=basket).json()["alternatives"][-1]
        return {item["option"]["description"] for item in options}

    assert target not in names()
    source.update(allowed_targets=[target], allow_fruit_swap=False)
    assert names() == {source["description"], target}
    source["locked"] = True
    assert names() == {source["description"]}
    demo = client.get("/api/community-example").json()["result"]
    assert (demo["median_clp"], demo["low_central_clp"], demo["high_central_clp"]) == (2000, 1990, 2190)
