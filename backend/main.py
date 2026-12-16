from datetime import date
from functools import cache
from typing import Annotated

from fastapi import Depends, FastAPI, HTTPException, Path, Query, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from pydantic import AnyHttpUrl, Field, PostgresDsn
from pydantic_settings import BaseSettings, SettingsConfigDict
from sqlalchemy import create_engine, text
from sqlalchemy.exc import SQLAlchemyError

from .catalog import Catalog, Coverage, PriceSeries, coverage, read_catalog, read_price_series
from .off import Label, lookup
from .optimizations import Basket, Result, optimize
from .quotas import Quota, enforce

RequestsPerMinute = Annotated[int, Field(ge=1, le=300)]


class Settings(BaseSettings):
    model_config = SettingsConfigDict(hide_input_in_errors=True)

    off_user_agent: str = "CanastaClara/0.2 (https://github.com/sebastianolmos/canasta-clara)"
    database_url: PostgresDsn
    web_origin: AnyHttpUrl = AnyHttpUrl("http://localhost:5173")
    render: bool = False
    catalog_requests_per_minute: RequestsPerMinute = 90
    optimization_requests_per_minute: RequestsPerMinute = 30
    barcode_requests_per_minute: RequestsPerMinute = 10


settings = Settings()
catalog_quota = Quota(settings.catalog_requests_per_minute)
optimization_quota = Quota(settings.optimization_requests_per_minute)
barcode_quota = Quota(settings.barcode_requests_per_minute)
limit_catalog = Depends(enforce(catalog_quota, "consultar el catálogo", render=settings.render))
limit_optimization = Depends(enforce(
    optimization_quota, "comparar canastas", render=settings.render,
))
limit_barcode = Depends(enforce(barcode_quota, "consultar códigos", render=settings.render))
quota_response = {
    "description": "Límite de solicitudes",
    "headers": {"Retry-After": {"schema": {"type": "integer"}, "description": "Espera en segundos"}},
}
engine = create_engine(
    str(settings.database_url),
    hide_parameters=True,
    pool_pre_ping=True,
    pool_size=4,
    max_overflow=0,
    pool_timeout=3,
    connect_args={"connect_timeout": 3},
)
app = FastAPI(title="Canasta Clara")
app.add_middleware(
    CORSMiddleware,
    allow_origins=[str(settings.web_origin).rstrip("/")],
    allow_methods=["GET", "POST"],
    expose_headers=["Retry-After"],
)


@app.exception_handler(SQLAlchemyError)
def database_error(request: Request, error: SQLAlchemyError):
    return JSONResponse(status_code=503, content={"detail": "Catálogo no disponible."})


@app.get("/api/health", responses={503: {"description": "Catálogo no disponible"}})
def health() -> dict[str, str]:
    with engine.connect() as connection:
        connection.execute(text("SELECT 1 FROM catalog.prices LIMIT 1")).scalar_one()
    return {"status": "ok"}


@app.get("/api/catalog", dependencies=[limit_catalog], responses={
    429: quota_response, 503: {"description": "Catálogo no disponible"},
})
def catalog(
    region_id: Annotated[int, Query(ge=0, le=16, description="0 consulta todas las regiones")] = 13,
    sector: Annotated[str, Query(min_length=1, max_length=100, description="Se aplica a una región concreta")] = "Centro",
    week: date = date(2026, 12, 7),
    channel: Annotated[str, Query(max_length=50)] = "",
    q: Annotated[str, Query(max_length=80)] = "",
    page: Annotated[int, Query(ge=1, le=10000)] = 1,
    size: Annotated[int, Query(ge=1, le=100)] = 50,
) -> Catalog:
    with engine.connect() as connection:
        return read_catalog(connection, region_id, sector, week, channel, q, page, size)


@app.get("/api/price-series", dependencies=[limit_catalog], responses={
    429: quota_response, 503: {"description": "Catálogo no disponible"},
})
def price_series(
    region_id: Annotated[int, Query(ge=1, le=16)],
    sector: Annotated[str, Query(min_length=1, max_length=100)],
    channel: Annotated[str, Query(min_length=1, max_length=50)],
    category: Annotated[str, Query(min_length=1, max_length=100)],
    description: Annotated[str, Query(min_length=1, max_length=250)],
    unit: Annotated[str, Query(min_length=1, max_length=50)],
    start: Annotated[date, Query(description="Primer lunes incluido")],
    end: Annotated[date, Query(description="Último lunes incluido, hasta 52 semanas")],
) -> PriceSeries:
    if start.weekday() != 0 or end.weekday() != 0 or not 0 <= (end - start).days <= 51 * 7:
        raise HTTPException(422, "Elige dos lunes en orden, con un máximo de 52 semanas.")
    with engine.connect() as connection:
        return read_price_series(connection, region_id, sector, channel, category,
                                 description, unit, start, end)


@app.get("/api/coverage", dependencies=[limit_catalog], responses={429: quota_response})
@cache
def markets() -> list[Coverage]:
    with engine.connect() as connection:
        return coverage(connection)


@app.get("/api/products/{code}", dependencies=[limit_barcode], responses={
    404: {"description": "Código desconocido"}, 429: quota_response,
    502: {"description": "Proveedor no disponible"}, 504: {"description": "Tiempo agotado"},
})
def product(code: Annotated[str, Path(pattern=r"^([0-9]{8}|[0-9]{12,14})$")]) -> Label:
    label = lookup(code, settings.off_user_agent)
    if label is None:
        raise HTTPException(404, "Código no encontrado en Open Food Facts.")
    return label


@app.post("/api/optimizations", dependencies=[limit_optimization], responses={
    429: quota_response, 503: {"description": "Catálogo no disponible"},
})
def optimization(basket: Basket) -> Result:
    return optimize(engine, basket)
