import unicodedata
from datetime import date

from pydantic import BaseModel, PositiveInt
from sqlalchemy import Connection, text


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
    sector: str
    week_start: date
    week_end: date | None
    total: int
    items: list[Product]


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


QUERY = text("""
    SELECT m.region, p.id, p.description, p.category, p.unit, p.measure, p.amount,
           p.pack, p.kg_co2e_per_kg, m.channel, r.low, r.high, r.mean_clp, r.week_end
""" + FROM_PRICES + """
    AND m.region_id = :region_id AND m.sector = :sector AND r.week_start = :week
    AND m.channel = ANY(:channels)
    ORDER BY p.category, p.description, p.id, m.channel
""")


def normalize(value: str) -> str:
    return "".join(c for c in unicodedata.normalize("NFD", value.lower())
                   if not unicodedata.combining(c)).replace("|", " ")


def read_catalog(connection: Connection, region_id: int, sector: str, week: date,
                 channel: str, q: str, page: int, size: int) -> Catalog:
    channels = [channel] if channel else ["Feria libre", "Supermercado"]
    rows = connection.execute(QUERY, {
        "region_id": region_id, "sector": sector, "week": week, "channels": channels,
    }).mappings()
    # One sector and week contain at most a few hundred presentations.
    groups: dict[int, list[Quote]] = {}
    products = {}
    region = None
    ends = set()
    words = normalize(q).split()
    for row in rows:
        region = row.region
        ends.add(row.week_end)
        name = normalize(row.description)
        if all(word in name for word in words):
            products[row.id] = row
            groups.setdefault(row.id, []).append(Quote.model_validate(row))

    items = []
    for pid, quotes in groups.items():
        if len(quotes) != len(channels) or len({quote.week_end for quote in quotes}) != 1:
            continue
        prices = {quote.channel: quote.mean_clp for quote in quotes}
        items.append(Product(**products[pid], quotes=quotes,
                             feria_clp=prices.get("Feria libre"),
                             supermercado_clp=prices.get("Supermercado")))
    offset = (page - 1) * size
    return Catalog(region=region, sector=sector, week_start=week,
                   week_end=next(iter(ends)) if len(ends) == 1 else None,
                   total=len(items), items=items[offset:offset + size])
