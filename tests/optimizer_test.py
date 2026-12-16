from decimal import Decimal
from itertools import product
from random import Random

import pytest

from backend.optimizer import ComplexityLimit, Option, choose, quote, rank_group, score_group


def option(cost, score=0):
    return Option("", "", 1, cost, None, score)


def test_quantities():
    bulk = quote("Fruta", "Feria libre", 500, 1000, 0, 1001, 0.43)
    assert (bulk.cost, bulk.impact) == (501, Decimal("0.215"))
    package = quote("Arroz", "Supermercado", 501, 500, 500, 800, 2)
    assert (package.purchased, package.cost, package.impact) == (1000, 1600, 2)
    assert quote("", "", 12, 12, 12, 100, None).cost == 100
    with pytest.raises(ValueError):
        quote("", "", 1, 1000, 0, 200, None)


def test_scores():
    a = quote("", "Supermercado", 1000, 1000, 0, 100, 2)
    b = quote("", "Feria libre", 1000, 1000, 0, 200, 1)
    assert [o.score for o in score_group([a, b], (2, 1, 1))] == [625000, 750000]
    missing = option(200)
    assert score_group([a, missing], (0, 1, 0)) == [a]
    assert score_group([a, missing], (1, 9, 0))[1].score == 500000


def test_greedy_and_ties():
    # The largest gain per peso (6/3) prevents buying the better upgrade (9/5).
    groups = [[option(1), option(4, 6)], [option(1), option(6, 9)]]
    assert choose(groups, 7) == (2, [groups[0][0], groups[1][1]])
    a, b, c = option(3), option(2), option(2)
    assert choose([[a, b, c]], 3)[1][0] is b
    assert choose([[c, b]], 2)[1][0] is c


def test_local_rank_prefers_score_then_cost_and_keeps_tie_order():
    original = option(3, 5)
    cheaper = option(2, 5)
    tied = option(3, 5)
    economical = option(1, 4)
    ordered = rank_group([original, economical, cheaper, tied])
    assert ordered[0] is cheaper and ordered[1] is original
    assert ordered[2] is tied and ordered[3] is economical


def test_exhaustive():
    rng = Random(137)
    for _ in range(150):
        groups = [[option(rng.randint(1, 10), rng.randrange(5))
                   for _ in range(rng.randint(1, 4))] for _ in range(rng.randint(1, 5))]
        budget = rng.randrange(40)
        combinations = list(product(*[list(enumerate(group)) for group in groups]))
        ranked = [(-sum(o.score for _, o in combo), sum(o.cost for _, o in combo),
                   sum(i != 0 for i, _ in combo), tuple(i for i, _ in combo))
                  for combo in combinations]
        feasible = [r for r in ranked if r[1] <= budget]
        minimum, selected = choose(groups, budget)
        assert minimum == min(r[1] for r in ranked)
        if feasible:
            for group, i, actual in zip(groups, min(feasible)[3], selected, strict=True):
                assert group[i] is actual
        else:
            assert selected is None


def test_frontier_limit():
    groups = [[option(1), option(1 + 2**i, 2**i)] for i in range(15)]
    assert choose(groups[:-1], 100000)[1]
    with pytest.raises(ComplexityLimit):
        choose(groups, 100000)
