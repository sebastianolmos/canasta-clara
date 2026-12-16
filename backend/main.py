from datetime import date
from functools import cache
from typing import Annotated

from fastapi import Depends, FastAPI, HTTPException, Path, Query, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from pydantic import AnyHttpUrl, Field, PostgresDsn, SecretStr, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict
from sqlalchemy import Engine, create_engine, text
from sqlalchemy.exc import SQLAlchemyError

from .substitutions import eligible
from .catalog import QUERY, Catalog, Coverage, PriceSeries, coverage, read_catalog, read_price_series
from .off import Label, lookup
from .optimizations import Basket, Result, compare_profiles, optimize
from .price_reports import (
    BarcodePricesOut,
    PriceReportIn,
    PriceReportOut,
    PriceSummaryOut,
    read_barcode_prices,
    read_region_price_summary,
    submit_price_report,
)
from .quotas import Quota, client_key, enforce

RequestsPerMinute = Annotated[int, Field(ge=1, le=300)]
BarcodePath = Annotated[str, Path(pattern=r"^([0-9]{8}|[0-9]{12,14})$")]


class Settings(BaseSettings):
    model_config = SettingsConfigDict(hide_input_in_errors=True)

    off_user_agent: str = "CanastaClara/0.2 (https://github.com/sebastianolmos/canasta-clara)"
    database_url: PostgresDsn
    web_origin: AnyHttpUrl = AnyHttpUrl("http://localhost:5173")
    render: bool = False
    catalog_requests_per_minute: RequestsPerMinute = 90
    optimization_requests_per_minute: RequestsPerMinute = 30
    barcode_requests_per_minute: RequestsPerMinute = 10
    price_report_requests_per_minute: RequestsPerMinute = 5
    community_prices_enabled: bool = False
    community_database_url: PostgresDsn | None = None
    community_hmac_secret: SecretStr | None = None

    @model_validator(mode="after")
    def validate_community_settings(self) -> "Settings":
        if self.community_prices_enabled:
            secret = (
                self.community_hmac_secret.get_secret_value().strip()
                if self.community_hmac_secret is not None
                else ""
            )
            if self.community_database_url is None or len(secret) < 16:
                raise ValueError(
                    "COMMUNITY_DATABASE_URL and COMMUNITY_HMAC_SECRET (16+ chars) "
                    "are required when COMMUNITY_PRICES_ENABLED is true."
                )
        return self


def _build_engine(url: PostgresDsn, *, pool_size: int) -> Engine:
    return create_engine(
        str(url),
        hide_parameters=True,
        pool_pre_ping=True,
        pool_size=pool_size,
        max_overflow=0,
        pool_timeout=3,
        connect_args={"connect_timeout": 3},
    )


settings = Settings()
catalog_quota = Quota(settings.catalog_requests_per_minute)
optimization_quota = Quota(settings.optimization_requests_per_minute)
barcode_quota = Quota(settings.barcode_requests_per_minute)
report_quota = Quota(settings.price_report_requests_per_minute)
limit_catalog = Depends(enforce(catalog_quota, "consultar el catálogo", render=settings.render))
limit_optimization = Depends(enforce(
    optimization_quota, "comparar canastas", render=settings.render,
))
limit_barcode = Depends(enforce(barcode_quota, "consultar códigos", render=settings.render))
limit_price_report = Depends(enforce(
    report_quota, "registrar precios observados", render=settings.render,
))
quota_response = {
    "description": "Límite de solicitudes",
    "headers": {"Retry-After": {"schema": {"type": "integer"}, "description": "Espera en segundos"}},
}
engine = _build_engine(settings.database_url, pool_size=4)
community_engine = (
    _build_engine(settings.community_database_url, pool_size=2)
    if settings.community_database_url is not None
    else None
)
app = FastAPI(title="Canasta Clara")
app.add_middleware(
    CORSMiddleware,
    allow_origins=[str(settings.web_origin).rstrip("/")],
    allow_methods=["GET", "POST"],
    expose_headers=["Retry-After"],
)


def _require_community() -> tuple[Engine, str]:
    if (
        not settings.community_prices_enabled
        or community_engine is None
        or settings.community_hmac_secret is None
    ):
        raise HTTPException(
            503, detail={"code": "community_disabled", "message": "Aportes deshabilitados."},
        )
    return community_engine, settings.community_hmac_secret.get_secret_value()


@app.exception_handler(SQLAlchemyError)
def database_error(request: Request, error: SQLAlchemyError):
    path = request.url.path
    if path == "/api/price-reports" or path.endswith(("/price-summary", "/prices")):
        detail = "Precios colaborativos no disponibles."
    else:
        detail = "Catálogo no disponible."
    return JSONResponse(status_code=503, content={"detail": detail})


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
def product(code: BarcodePath) -> Label:
    label = lookup(code, settings.off_user_agent)
    if label is None:
        raise HTTPException(404, "Código no encontrado en Open Food Facts.")
    return label


@app.get("/api/products/{code}/price-summary", dependencies=[limit_catalog], responses={
    429: quota_response, 503: {"description": "Precios colaborativos no disponibles"},
})
def product_price_summary(
    code: BarcodePath,
    region_id: Annotated[int, Query(ge=1, le=16)] = 13,
    presentation: Annotated[str, Query(max_length=80)] = "",
) -> PriceSummaryOut:
    db_engine, _ = _require_community()
    return read_region_price_summary(
        db_engine,
        barcode=code,
        region_id=region_id,
        presentation=presentation or None,
    )


@app.get("/api/products/{code}/prices", dependencies=[limit_catalog], responses={
    429: quota_response, 503: {"description": "Precios colaborativos no disponibles"},
})
def product_prices(
    code: BarcodePath,
    region_id: Annotated[int | None, Query(ge=1, le=16)] = None,
    presentation: Annotated[str, Query(max_length=80)] = "",
) -> BarcodePricesOut:
    db_engine, _ = _require_community()
    return read_barcode_prices(
        db_engine,
        barcode=code,
        region_id=region_id,
        presentation=presentation or None,
    )


@app.post("/api/price-reports", status_code=201, dependencies=[limit_price_report], responses={
    409: {"description": "Aporte duplicado"},
    429: quota_response,
    503: {"description": "Precios colaborativos no disponibles"},
})
def create_price_report(report: PriceReportIn, request: Request) -> PriceReportOut:
    db_engine, secret = _require_community()
    return submit_price_report(
        db_engine,
        report,
        client_ip=client_key(request, settings.render),
        secret=secret,
    )


@app.post("/api/optimizations", dependencies=[limit_optimization], responses={
    429: quota_response, 503: {"description": "Catálogo no disponible"},
})
def optimization(basket: Basket) -> Result:
    return optimize(engine, basket)


@app.post("/api/optimizations/profiles", dependencies=[limit_optimization])
def profile_comparison(basket: Basket) -> dict[str, Result]:
    return compare_profiles(engine, basket)



@app.get("/api/substitutions", dependencies=[limit_catalog])
def substitutions(region_id: int, sector: str, week: date, channels: Annotated[list[str], Query(max_length=6)]):
    with engine.connect() as connection:
        rows = connection.execute(QUERY, dict(region_id=region_id, sector=sector, week=week,
                                              channels=channels)).mappings().all()
    return eligible(rows)


@app.get("/api/community-example")
def community_example():
    from .community import example_summary
    return example_summary()
