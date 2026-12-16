from datetime import date
from typing import Annotated, Literal

from fastapi import HTTPException
from pydantic import BaseModel, ConfigDict, Field, model_validator

from .catalog import QUERY
from .optimizer import ComplexityLimit, Option, choose, quote, score_group

Name = Annotated[str, Field(min_length=1, max_length=150)]
Weight = Annotated[int, Field(strict=True, ge=0, le=100)]
FRUIT = {"Manzana|Fuji royal|Primera", "Plátano|Sin especificar|Primera"}


class Input(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)


class Line(Input):
    description: Name
    unit: Name
    measure: Literal["g", "ml", "unit"]
    quantity: int = Field(strict=True, ge=1, le=100_000)
    channel: Name
    locked: bool = Field(False, strict=True)
    allow_fruit_swap: bool = Field(False, strict=True)


class Basket(Input):
    model_config = ConfigDict(json_schema_extra={"examples": [{
        "region_id": 13, "sector": "Centro", "week": "2026-12-07",
        "channels": ["Feria libre", "Supermercado"], "budget_clp": 4300,
        "economy": 0, "environment": 100, "fair": 0,
        "lines": [
            {"description": name, "unit": "$/kilo", "measure": "g", "quantity": 1000,
             "channel": "Supermercado", "allow_fruit_swap": name in FRUIT}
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

    @model_validator(mode="after")
    def validate_preferences(self):
        if not self.economy + self.environment + self.fair:
            raise ValueError("Elige al menos una prioridad positiva.")
        if any(line.channel not in self.channels for line in self.lines):
            raise ValueError("Incluye todos los canales originales en channels.")
        return self


class Summary(BaseModel):
    lines: list[Option]
    total_clp: int
    fair_percent: float
    kg_co2e: float | None
    covered_lines: int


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
            swap = (line.allow_fruit_swap and line.description in FRUIT
                    and row.description in FRUIT and row.category == original.category == "Frutas"
                    and row.unit == line.unit == "$/kilo" and row.measure == line.measure == "g")
            if row.week_end == original.week_end and (row.id == original.id or swap):
                candidates.append(row)
    return [quote(r.description, r.channel, line.quantity, r.amount, r.pack, r.mean_clp,
                  r.kg_co2e_per_kg if r.measure == "g" else None) for r in candidates]


def summarize(lines):
    total = sum(o.cost for o in lines)
    fair = sum(o.cost for o in lines if o.channel == "Feria libre")
    impacts = [o.impact for o in lines if o.impact is not None]
    return Summary(lines=lines, total_clp=total, fair_percent=round(100 * fair / total, 2),
                   kg_co2e=sum(impacts) if impacts else None, covered_lines=len(impacts))


def optimize(engine, basket: Basket) -> Result:
    with engine.connect() as connection:
        rows = connection.execute(QUERY, {
            "region_id": basket.region_id, "sector": basket.sector,
            "week": basket.week, "channels": basket.channels,
        }).mappings().all()

    weights = basket.economy, basket.environment, basket.fair
    groups = []
    unavailable = []
    for index, line in enumerate(basket.lines, 1):
        try:
            options = options_for(line, rows)
        except ValueError as error:
            raise HTTPException(422, f"Línea {index}. {error}") from error
        if any(o.impact is None for o in options):
            unavailable.append(index)
        groups.append(score_group(options, weights))

    try:
        minimum, selected = choose(groups, basket.budget_clp)
    except ComplexityLimit as error:
        raise HTTPException(422, str(error)) from error

    original = summarize([group[0] for group in groups])
    result = Result(region_id=basket.region_id, sector=basket.sector, week=basket.week,
                    original=original, minimum_clp=minimum, environment_unavailable=unavailable,
                    shortfall_clp=max(0, minimum - basket.budget_clp))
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
