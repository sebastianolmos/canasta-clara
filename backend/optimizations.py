from dataclasses import replace
from datetime import date
from decimal import Decimal
from typing import Annotated, Literal

from fastapi import HTTPException
from pydantic import BaseModel, ConfigDict, Field, model_validator

from .catalog import QUERY
from .substitutions import FUJI, relation
from .optimizer import ComplexityLimit, Option, choose, quote, rank_group, score_group

Name = Annotated[str, Field(min_length=1, max_length=150)]
Weight = Annotated[int, Field(strict=True, ge=0, le=100)]


class Input(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)


class Line(Input):
    description: Name
    unit: Name
    measure: Literal["g", "ml", "unit"]
    quantity: int = Field(strict=True, ge=1, le=100_000)
    channel: Name
    locked: bool = Field(False, strict=True)
    allowed_targets: list[Name] = Field(default_factory=list, max_length=10)
    allow_fruit_swap: bool = Field(False, strict=True)


class Choice(Input):
    line: int = Field(strict=True, ge=1, le=40)
    description: Name
    channel: Name


class Basket(Input):
    model_config = ConfigDict(json_schema_extra={"examples": [{
        "region_id": 13, "sector": "Centro", "week": "2026-12-07",
        "channels": ["Feria libre", "Supermercado"], "budget_clp": 4300,
        "economy": 0, "environment": 100, "fair": 0,
        "lines": [
            {"description": name, "unit": "$/kilo", "measure": "g", "quantity": 1000,
             "channel": "Supermercado", "allow_fruit_swap": name == FUJI}
            for name in ("Papa|Asterix|Primera", "Tomate|Larga vida|Primera",
                         "Manzana|Fuji royal|Primera")
        ],
    }]})

    region_id: int = Field(strict=True, ge=1, le=16)
    sector: Name
    week: date
    channels: list[Name] = Field(min_length=1, max_length=6)
    budget_clp: int = Field(strict=True, ge=0, le=100_000_000)
    economy: Weight = 100
    environment: Weight = 0
    fair: Weight = 0
    lines: list[Line] = Field(min_length=1, max_length=40)
    choice: Choice | None = None

    @model_validator(mode="after")
    def validate_preferences(self):
        if not self.economy + self.environment + self.fair:
            raise ValueError("Elige al menos una prioridad positiva.")
        if any(line.channel not in self.channels for line in self.lines):
            raise ValueError("Incluye todos los canales originales en channels.")
        if self.choice and self.choice.line > len(self.lines):
            raise ValueError("La elección debe corresponder a una línea de la canasta.")
        return self


class Summary(BaseModel):
    lines: list[Option]
    total_clp: int
    fair_percent: float
    kg_co2e: float | None
    covered_lines: int


class RankedOption(BaseModel):
    option: Option
    reasons: list[str]
    delta_clp: int
    delta_kg_co2e: Decimal | None
    balance_if_only_change_clp: int
    minimum_with_option_clp: int


class Result(BaseModel):
    source: str = "ODEPA"
    region_id: int
    sector: str
    week: date
    minimum_clp: int
    shortfall_clp: int
    original: Summary
    proposal: Summary | None = None
    savings_clp: int | None = None
    savings_percent: float | None = None
    extra_clp: int | None = None
    avoided_kg_co2e: float | None = None
    comparable_lines: int = 0
    environment_unavailable: list[int]
    alternatives: list[list[RankedOption]]


def options_for(line, rows):
    matches = [r for r in rows if r.description == line.description and r.unit == line.unit
               and r.measure == line.measure and r.channel == line.channel]
    if len(matches) != 1:
        raise ValueError("Revisa presentación, canal, zona y semana del precio original.")
    original = matches[0]
    candidates = [original]
    if not line.locked:
        for row in rows:
            if row.channel == line.channel and row.id == original.id:
                continue
            rule = relation(original, row)
            swap = rule and (row.description in line.allowed_targets
                             or (rule.legacy and line.allow_fruit_swap))
            if row.week_end == original.week_end and (row.id == original.id or swap):
                candidates.append(row)
    return [replace(quote(r.description, r.channel, line.quantity, r.amount, r.pack, r.mean_clp,
                  r.kg_co2e_per_kg if r.measure == "g" else None), price_range=(r.low, r.high)) for r in candidates]


def summarize(lines):
    total = sum(o.cost for o in lines)
    fair = sum(o.cost for o in lines if o.channel == "Feria libre")
    impacts = [o.impact for o in lines if o.impact is not None]
    return Summary(lines=lines, total_clp=total, fair_percent=round(100 * fair / total, 2),
                   kg_co2e=sum(impacts) if impacts else None, covered_lines=len(impacts))


def explain(option, group, line, weights, has_factors):
    economy, environment, fair = weights
    if line.locked:
        return ["Producto y canal fijados en tu lista."]
    if environment and not has_factors and not (economy or fair):
        return ["Se conserva la referencia original por falta de factores ambientales."]
    if len(group) == 1:
        return ["Única referencia disponible para esta línea con los permisos actuales."]

    reasons = []
    if economy and option.cost == min(candidate.cost for candidate in group):
        reasons.append("Menor costo de la línea.")
    if environment:
        if not has_factors:
            reasons.append("El puntaje usa las prioridades disponibles por falta de factores ambientales.")
        elif option.impact == min(candidate.impact for candidate in group):
            reasons.append("Menor huella estimada de la línea.")
    if fair and option.channel == "Feria libre":
        reasons.append("Cumple la preferencia por feria libre.")
    return reasons or ["Las otras opciones tienen un mejor indicador en alguna prioridad del perfil."]


def prepare(engine, basket: Basket):
    with engine.connect() as connection:
        rows = connection.execute(QUERY, {
            "region_id": basket.region_id, "sector": basket.sector,
            "week": basket.week, "channels": basket.channels,
        }).mappings().all()

    candidates = []
    for index, line in enumerate(basket.lines, 1):
        try:
            candidates.append(options_for(line, rows))
        except ValueError as error:
            raise HTTPException(422, f"Línea {index}. {error}") from error
    return candidates


PROFILES = {
    "Menor precio": (100, 0, 0),
    "Equilibrado": (50, 30, 20),
    "Menor huella": (0, 100, 0),
    "Preferir feria libre": (0, 0, 100),
}


def optimize(engine, basket: Basket) -> Result:
    return solve(basket, prepare(engine, basket), (basket.economy, basket.environment, basket.fair))


def compare_profiles(engine, basket: Basket) -> dict[str, Result]:
    candidates = prepare(engine, basket)
    return {name: solve(basket, candidates, weights) for name, weights in PROFILES.items()}


def solve(basket, candidates, weights):
    unavailable = [i for i, group in enumerate(candidates, 1) if any(o.impact is None for o in group)]
    groups = [score_group(options, weights) for options in candidates]
    original = summarize([group[0] for group in groups])
    minima = [min(option.cost for option in group) for group in groups]
    cheapest_total = sum(minima)
    rankings = []
    for index, (group, line, cheapest) in enumerate(zip(groups, basket.lines, minima, strict=True), 1):
        before = group[0]
        rankings.append([
            RankedOption(
                option=option,
                reasons=explain(option, group, line, weights, index not in unavailable),
                delta_clp=option.cost - before.cost,
                delta_kg_co2e=(option.impact - before.impact
                               if option.impact is not None and before.impact is not None else None),
                balance_if_only_change_clp=basket.budget_clp - original.total_clp + before.cost - option.cost,
                minimum_with_option_clp=cheapest_total - cheapest + option.cost,
            )
            for option in rank_group(group)
        ])

    choice = basket.choice
    if choice:
        group = groups[choice.line - 1]
        matches = [option for option in group if (option.description, option.channel) ==
                   (choice.description, choice.channel)]
        if len(matches) != 1:
            raise HTTPException(422, f"Línea {choice.line}. La elección no está disponible para esta comparación.")
        groups[choice.line - 1] = matches

    try:
        minimum, selected = choose(groups, basket.budget_clp)
    except ComplexityLimit as error:
        raise HTTPException(422, str(error)) from error

    result = Result(region_id=basket.region_id, sector=basket.sector, week=basket.week,
                    original=original, minimum_clp=minimum, environment_unavailable=unavailable,
                    shortfall_clp=max(0, minimum - basket.budget_clp), alternatives=rankings)
    if selected:
        proposal = summarize(selected)
        result.proposal = proposal
        savings = original.total_clp - proposal.total_clp
        result.savings_clp = savings
        result.extra_clp = max(0, -savings)
        result.savings_percent = round(100 * savings / original.total_clp, 2)
        differences = [a.impact - b.impact for a, b in zip(original.lines, selected, strict=True)
                       if a.impact is not None and b.impact is not None]
        result.comparable_lines = len(differences)
        if differences:
            result.avoided_kg_co2e = float(sum(differences))
    return result
