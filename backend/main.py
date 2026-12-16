from datetime import date
from functools import cache
from typing import Annotated

from fastapi import FastAPI, HTTPException, Path, Query, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from pydantic import AnyHttpUrl, PostgresDsn
from pydantic_settings import BaseSettings, SettingsConfigDict
from sqlalchemy import create_engine, text
from sqlalchemy.exc import SQLAlchemyError

from .catalog import Catalog, Coverage, coverage, read_catalog
from .off import Label, lookup
from .optimizations import Basket, Result, optimize


class Settings(BaseSettings):
    model_config = SettingsConfigDict(hide_input_in_errors=True)

    off_user_agent: str = "CanastaClara/0.2 (https://github.com/sebastianolmos/canasta-clara)"
    database_url: PostgresDsn
    web_origin: AnyHttpUrl = AnyHttpUrl("http://localhost:5173")


settings = Settings()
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
)


@app.exception_handler(SQLAlchemyError)
def database_error(request: Request, error: SQLAlchemyError):
    return JSONResponse(status_code=503, content={"detail": "Catálogo no disponible."})


@app.get("/api/health", responses={503: {"description": "Catálogo no disponible"}})
def health() -> dict[str, str]:
    with engine.connect() as connection:
        connection.execute(text("SELECT 1 FROM catalog.prices LIMIT 1")).scalar_one()
    return {"status": "ok"}


@app.get("/api/catalog", responses={503: {"description": "Catálogo no disponible"}})
def catalog(
    region_id: Annotated[int, Query(ge=1, le=16)] = 13,
    sector: Annotated[str, Query(min_length=1, max_length=100)] = "Centro",
    week: date = date(2026, 12, 7),
    channel: Annotated[str, Query(max_length=50)] = "",
    q: Annotated[str, Query(max_length=80)] = "",
    page: Annotated[int, Query(ge=1, le=10000)] = 1,
    size: Annotated[int, Query(ge=1, le=100)] = 50,
) -> Catalog:
    with engine.connect() as connection:
        return read_catalog(connection, region_id, sector, week, channel, q, page, size)


@app.get("/api/coverage")
@cache
def markets() -> list[Coverage]:
    with engine.connect() as connection:
        return coverage(connection)


@app.get("/api/products/{code}", responses={
    404: {"description": "Código desconocido"}, 429: {"description": "Límite de consultas"},
    502: {"description": "Proveedor no disponible"}, 504: {"description": "Tiempo agotado"},
})
def product(code: Annotated[str, Path(pattern=r"^([0-9]{8}|[0-9]{12,14})$")]) -> Label:
    label = lookup(code, settings.off_user_agent)
    if label is None:
        raise HTTPException(404, "Código no encontrado en Open Food Facts.")
    return label


@app.post("/api/optimizations", responses={503: {"description": "Catálogo no disponible"}})
def optimization(basket: Basket) -> Result:
    return optimize(engine, basket)
