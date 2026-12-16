from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from pydantic import AnyHttpUrl, PostgresDsn
from pydantic_settings import BaseSettings
from sqlalchemy import create_engine, text
from sqlalchemy.exc import SQLAlchemyError

from .catalog import Catalog, read_catalog


class Settings(BaseSettings):
    database_url: PostgresDsn
    web_origin: AnyHttpUrl = AnyHttpUrl("http://localhost:5173")


settings = Settings()
engine = create_engine(
    str(settings.database_url),
    pool_pre_ping=True,
    pool_timeout=3,
    connect_args={"connect_timeout": 3},
)
app = FastAPI(title="Canasta Clara")
app.add_middleware(
    CORSMiddleware,
    allow_origins=[str(settings.web_origin).rstrip("/")],
    allow_methods=["GET"],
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
def catalog() -> Catalog:
    with engine.connect() as connection:
        return read_catalog(connection)
