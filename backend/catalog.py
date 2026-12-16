from datetime import date

from pydantic import BaseModel, PositiveInt
from sqlalchemy import Connection, text


class Product(BaseModel):
    id: int
    description: str
    category: str
    unit: str
    feria_clp: PositiveInt
    supermercado_clp: PositiveInt


class Catalog(BaseModel):
    source: str = "ODEPA"
    region: str
    sector: str
    week_start: date
    week_end: date
    items: list[Product]


# Keep the reference slice identical for the sample and the optional history.
QUERY = text("""
    SELECT p.id, p.description, p.category, p.unit,
           a.mean_clp AS feria_clp, b.mean_clp AS supermercado_clp
    FROM catalog.markets f
    JOIN catalog.markets s USING (region_id, sector)
    JOIN catalog.prices a ON a.market_id = f.id
    JOIN catalog.prices b ON b.market_id = s.id AND b.product_id = a.product_id
        AND b.week_start = a.week_start AND b.week_end = a.week_end
    JOIN catalog.products p ON p.id = a.product_id
    WHERE f.region_id = 13 AND f.sector = :sector
      AND f.channel = 'Feria libre' AND s.channel = 'Supermercado'
      AND a.week_start = :week_start AND a.week_end = :week_end
    ORDER BY p.category, p.description, p.id
""")


def read_catalog(connection: Connection) -> Catalog:
    period = {
        "sector": "Centro",
        "week_start": date(2026, 12, 7),
        "week_end": date(2026, 12, 11),
    }
    rows = connection.execute(QUERY, period).mappings()
    return Catalog(
        region="Región Metropolitana de Santiago",
        **period,
        items=[Product.model_validate(row) for row in rows],
    )
