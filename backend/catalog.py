import unicodedata
from datetime import date, timedelta

from pydantic import BaseModel, ConfigDict, PositiveInt
from sqlalchemy import Connection, text

from .seasonality import MAX_HISTORY_WEEKS, SeasonalityStatus, analyze_seasonality


class Coverage(BaseModel):
    region_id: int
    sector: str
    channel: str
    weeks: list[date]


class Quote(BaseModel):
    channel: str
    low: PositiveInt
    high: PositiveInt
    mean_clp: PositiveInt
    week_end: date


class Product(BaseModel):
    id: int
    region_id: int
    region: str
    sector: str
    description: str
    category: str
    unit: str
    measure: str
    amount: PositiveInt
    pack: int
    kg_co2e_per_kg: float | None
    quotes: list[Quote]
    feria_clp: PositiveInt | None
    supermercado_clp: PositiveInt | None


class Catalog(BaseModel):
    source: str = "ODEPA"
    region: str | None
    sector: str | None
    week_start: date
    week_end: date | None
    total: int
    items: list[Product]


class WeeklyQuote(BaseModel):
    week_end: date
    mean_clp: PositiveInt


class PriceWeek(BaseModel):
    week_start: date
    observation: WeeklyQuote | None


class SeasonalWeek(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    iso_week: PositiveInt
    reference_monday: date
    median_clp: PositiveInt
    below_annual_percent: PositiveInt
    observations: PositiveInt
    years: list[int]


class Seasonality(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    status: SeasonalityStatus
    min_comparable_weeks: PositiveInt
    min_years_per_week: PositiveInt
    observations: int
    comparable_weeks: int
    years: list[int]
    annual_median_clp: PositiveInt | None
    reference_iso_week: PositiveInt
    reference_median_clp: PositiveInt | None
    cheapest_weeks: list[SeasonalWeek]


class PriceSeries(BaseModel):
    source: str = "ODEPA"
    weeks: list[PriceWeek]
    seasonality: Seasonality


# Exclude wholesale and bulk formats from both the controls and the results.
FROM_PRICES = """
    FROM catalog.prices r
    JOIN catalog.markets m ON m.id = r.market_id
    JOIN catalog.products p ON p.id = r.product_id
    WHERE m.channel <> 'Mercado Mayorista' AND p.pack <= p.amount
"""


def coverage(connection: Connection) -> list[Coverage]:
    query = text("""
        SELECT region_id, sector, channel,
               array_agg(DISTINCT week_start ORDER BY week_start DESC) AS weeks
    """ + FROM_PRICES + """
        GROUP BY region_id, sector, channel ORDER BY region_id, sector, channel
    """)
    return [Coverage.model_validate(row) for row in connection.execute(query).mappings()]


QUOTES = """
    SELECT m.region_id, m.region, m.sector, p.id, p.description, p.category, p.unit, p.measure, p.amount,
           p.pack, p.kg_co2e_per_kg, m.channel, r.low, r.high, r.mean_clp, r.week_end
""" + FROM_PRICES + """
    AND r.week_start = :week AND m.channel = ANY(:channels)
"""
ORDER = "ORDER BY m.region_id, m.sector, p.category, p.description, p.id, m.channel"
QUERY = text(QUOTES + "AND m.region_id = :region_id AND m.sector = :sector\n" + ORDER)
ALL_QUOTES = text(QUOTES + ORDER)
WEEKLY_PRICES = text("""
    SELECT r.week_start, r.week_end, r.mean_clp
""" + FROM_PRICES + """
    AND m.region_id = :region_id AND m.sector = :sector AND m.channel = :channel
    AND p.category = :category AND p.description = :description AND p.unit = :unit
    AND r.week_start BETWEEN :start AND :end
""")


def read_price_series(connection: Connection, region_id: int, sector: str, channel: str,
                      category: str, description: str, unit: str, start: date,
                      end: date) -> PriceSeries:
    history_start = min(start, end - timedelta(weeks=MAX_HISTORY_WEEKS - 1))
    rows = list(connection.execute(WEEKLY_PRICES, {
        "region_id": region_id, "sector": sector, "channel": channel, "category": category,
        "description": description, "unit": unit, "start": history_start, "end": end,
    }).mappings())
    observed = {
        row["week_start"]: WeeklyQuote.model_validate(row)
        for row in rows if row["week_start"] >= start
    }
    weeks = [start + timedelta(days=offset) for offset in range(0, (end - start).days + 1, 7)]
    seasonality = analyze_seasonality(
        [(row["week_start"], row["mean_clp"]) for row in rows], end,
    )
    return PriceSeries(
        weeks=[PriceWeek(week_start=week, observation=observed.get(week)) for week in weeks],
        seasonality=Seasonality.model_validate(seasonality),
    )


def normalize(value: str) -> str:
    return "".join(c for c in unicodedata.normalize("NFD", value.lower())
                   if not unicodedata.combining(c)).replace("|", " ")


def read_catalog(connection: Connection, region_id: int, sector: str, week: date,
                 channel: str, q: str, page: int, size: int) -> Catalog:
    channels = [channel] if channel else ["Feria libre", "Supermercado"]
    all_regions = region_id == 0
    params = {"week": week, "channels": channels}
    if not all_regions:
        params.update(region_id=region_id, sector=sector)
    rows = connection.execute(ALL_QUOTES if all_regions else QUERY, params).mappings()
    groups: dict[tuple[int, str, int], list[Quote]] = {}
    products = {}
    region = None
    ends = set()
    words = normalize(q).split()
    for row in rows:
        if not all_regions:
            region = row["region"]
        ends.add(row["week_end"])
        name = normalize(row["description"])
        if all(word in name for word in words):
            key = (row["region_id"], row["sector"], row["id"])
            products[key] = row
            groups.setdefault(key, []).append(Quote.model_validate(row))

    items = []
    for key, quotes in groups.items():
        if len(quotes) != len(channels) or len({quote.week_end for quote in quotes}) != 1:
            continue
        prices = {quote.channel: quote.mean_clp for quote in quotes}
        items.append(Product(**products[key], quotes=quotes,
                             feria_clp=prices.get("Feria libre"),
                             supermercado_clp=prices.get("Supermercado")))
    offset = (page - 1) * size
    return Catalog(region=region, sector=None if all_regions else sector, week_start=week,
                   week_end=next(iter(ends)) if len(ends) == 1 else None,
                   total=len(items), items=items[offset:offset + size])
