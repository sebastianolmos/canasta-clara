"""Pure basket calculations. The first option in each group is the original."""

from dataclasses import dataclass, replace
from decimal import Decimal


@dataclass(frozen=True)
class Option:
    description: str
    channel: str
    purchased: int
    cost: int
    impact: Decimal | None
    score: int = 0
    price_range: tuple[int, int] | None = None


def quote(description, channel, quantity, amount, pack, price, factor):
    purchased = ((quantity + pack - 1) // pack) * pack if pack else quantity
    cost = (2 * purchased * price + amount) // (2 * amount)
    if not cost:
        raise ValueError("Aumenta la cantidad para obtener un precio de al menos $1.")
    impact = Decimal(str(factor)) * purchased / 1000 if factor else None
    return Option(description, channel, purchased, cost, impact)


def score_group(options: list[Option], weights: tuple[int, int, int]) -> list[Option]:
    economy, environment, fair = weights
    cheapest = min(o.cost for o in options)
    if all(o.impact for o in options):
        lowest = min(o.impact for o in options)
    else:
        environment = 0
    total = economy + environment + fair
    if not total:
        return options[:1]

    scored = []
    for o in options:
        value = Decimal(economy * cheapest) / o.cost
        if environment:
            value += environment * lowest / o.impact
        if o.channel == "Feria libre":
            value += fair
        scored.append(replace(o, score=round(value * 1_000_000 / total)))
    return scored


def rank_group(group: list[Option]) -> list[Option]:
    # Stable sorting keeps the original first in exact ties, then catalog order.
    return sorted(group, key=lambda option: (-option.score, option.cost))


class ComplexityLimit(ValueError):
    pass


def choose(groups: list[list[Option]], budget: int) -> tuple[int, list[Option] | None]:
    minimum = sum(min(o.cost for o in group) for group in groups)
    if minimum > budget:
        return minimum, None

    # At equal cost minimize negative utility, changes, then option indices.
    frontier = {0: (0, 0, ())}
    work = 0
    for group in groups:
        work += len(frontier) * len(group)
        if work > 32_768:
            raise ComplexityLimit("Bloquea más líneas o reduce los canales de comparación.")
        candidates = {}
        for cost, (negative, changes, path) in frontier.items():
            for i, option in enumerate(group):
                new_cost = cost + option.cost
                if new_cost > budget:
                    continue
                state = (negative - option.score, changes + (i != 0), path + (i,))
                if new_cost not in candidates or state < candidates[new_cost]:
                    candidates[new_cost] = state

        frontier = {}
        best = None
        for cost, state in sorted(candidates.items()):
            if best is None or state[0] < best:
                frontier[cost] = state
                best = state[0]

    # Utility strictly increases along the sorted frontier.
    indices = frontier[max(frontier)][2]
    return minimum, [group[i] for group, i in zip(groups, indices, strict=True)]
