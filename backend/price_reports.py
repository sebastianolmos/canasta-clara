"""Database adapter and Pydantic contracts for voluntary community price reports."""

from __future__ import annotations

from datetime import date, datetime, timedelta, timezone
from typing import Literal

from fastapi import HTTPException
from pydantic import BaseModel, ConfigDict, Field, StrictInt
from sqlalchemy import Engine, text

from .community import (
    DomainValidationError,
    FormatPriceAggregate,
    PlacePriceAggregate,
    ReportRecord,
    SummaryStatus,
    WINDOW_DAYS,
    check_contextual_outlier,
    latest_per_reporter,
    list_barcode_prices,
    normalize_presentation,
    pseudonymize_client,
    summarize_region_prices,
    today_chile,
    validate_report,
)

COMMUNITY_SOURCE = "Aportes comunitarios no verificados"
IDENTITY_NOTE = (
    "Agrupado por orígenes de red seudónimos (sin cuentas personales); "
    "se considera un único aporte vigente por origen en cada grupo."
)


class PriceReportIn(BaseModel):
    model_config = ConfigDict(
        extra="forbid",
        json_schema_extra={
            "examples": [{
                "barcode": "7800159081409",
                "presentation": "200 g",
                "price_clp": 1990,
                "region_id": 13,
                "commune": "Santiago",
                "store_name": "Supermercado Centro",
                "observed_on": "2026-12-16",
                "consent": True,
            }]
        },
    )

    barcode: str = Field(min_length=8, max_length=14)
    presentation: str = Field(min_length=1, max_length=80)
    price_clp: StrictInt
    region_id: int = Field(ge=1, le=16)
    commune: str = Field(min_length=1, max_length=80)
    store_name: str | None = Field(default=None, max_length=120)
    observed_on: date
    consent: bool


class PriceReportOut(BaseModel):
    status: Literal["recorded"] = "recorded"
    source: str = COMMUNITY_SOURCE
    barcode: str
    presentation: str
    format_key: str
    price_clp: int
    region_id: int
    commune: str
    store_name: str | None
    observed_on: date
    recorded_at: datetime


class PlacePriceOut(BaseModel):
    name: str
    reporters: int
    median_clp: int
    low_central_clp: int
    high_central_clp: int
    last_observed_on: date
    updated_at: datetime


class FormatPriceOut(BaseModel):
    region_id: int
    presentation: str
    format_key: str
    reporters: int
    median_clp: int
    low_central_clp: int
    high_central_clp: int
    first_observed_on: date
    last_observed_on: date
    updated_at: datetime
    communes: list[PlacePriceOut]
    stores: list[PlacePriceOut]


class PriceSummaryOut(BaseModel):
    source: str = COMMUNITY_SOURCE
    identity_note: str = IDENTITY_NOTE
    barcode: str
    region_id: int
    status: SummaryStatus
    window_days: int
    min_reporters: int
    period_start: date
    period_end: date
    total_reporters_in_region: int
    formats: list[FormatPriceOut]


class BarcodePricesOut(BaseModel):
    source: str = COMMUNITY_SOURCE
    identity_note: str = IDENTITY_NOTE
    barcode: str
    window_days: int
    min_reporters: int
    period_start: date
    period_end: date
    insufficient_groups: int
    groups: list[FormatPriceOut]


def _row_to_record(row) -> ReportRecord:
    return ReportRecord(
        id=int(row["id"]),
        barcode=row["barcode"],
        presentation=row["presentation"],
        format_key=row["format_key"],
        price_clp=int(row["price_clp"]),
        region_id=int(row["region_id"]),
        commune=row["commune"],
        commune_key=row["commune_key"],
        store_name=row["store_name"],
        store_key=row["store_key"],
        observed_on=row["observed_on"],
        created_at=row["created_at"],
        status=row["status"],
        reporter_hash=row["reporter_hash"].strip(),
    )


def _place_out(item: PlacePriceAggregate) -> PlacePriceOut:
    return PlacePriceOut(
        name=item.name,
        reporters=item.reporters,
        median_clp=item.median_clp,
        low_central_clp=item.low_central_clp,
        high_central_clp=item.high_central_clp,
        last_observed_on=item.last_observed_on,
        updated_at=item.updated_at,
    )


def _format_out(item: FormatPriceAggregate) -> FormatPriceOut:
    return FormatPriceOut(
        region_id=item.region_id,
        presentation=item.presentation,
        format_key=item.format_key,
        reporters=item.reporters,
        median_clp=item.median_clp,
        low_central_clp=item.low_central_clp,
        high_central_clp=item.high_central_clp,
        first_observed_on=item.first_observed_on,
        last_observed_on=item.last_observed_on,
        updated_at=item.updated_at,
        communes=[_place_out(c) for c in item.communes],
        stores=[_place_out(s) for s in item.stores],
    )


def submit_price_report(
    engine: Engine,
    payload: PriceReportIn,
    *,
    client_ip: str,
    secret: str,
    now: datetime | None = None,
) -> PriceReportOut:
    recorded_at = now or datetime.now(timezone.utc)
    ref_today = today_chile() if now is None else recorded_at.astimezone(timezone(timedelta(hours=-3))).date()
    reporter_hash = pseudonymize_client(client_ip, secret)
    try:
        validated = validate_report(
            barcode=payload.barcode,
            presentation=payload.presentation,
            price_clp=payload.price_clp,
            region_id=payload.region_id,
            commune=payload.commune,
            store_name=payload.store_name,
            observed_on=payload.observed_on,
            consent=payload.consent,
            reporter_hash=reporter_hash,
            today=ref_today,
        )
    except DomainValidationError as exc:
        raise HTTPException(422, str(exc)) from exc

    window_start = ref_today - timedelta(days=WINDOW_DAYS)
    with engine.begin() as connection:
        existing_rows = connection.execute(
            text("""
                SELECT id, barcode, presentation, format_key, price_clp, region_id,
                       commune, commune_key, store_name, store_key, observed_on,
                       created_at, status, reporter_hash
                FROM community.price_reports
                WHERE barcode = :barcode
                  AND region_id = :region_id
                  AND format_key = :format_key
                  AND status = 'active'
                  AND observed_on BETWEEN :window_start AND :window_end
            """),
            {
                "barcode": validated.barcode,
                "region_id": validated.region_id,
                "format_key": validated.format_key,
                "window_start": window_start,
                "window_end": ref_today,
            },
        ).mappings().all()

        cohort_records = [_row_to_record(r) for r in existing_rows]
        cohort_prices = [r.price_clp for r in latest_per_reporter(cohort_records)]
        try:
            check_contextual_outlier(validated.price_clp, cohort_prices)
        except DomainValidationError as exc:
            raise HTTPException(422, str(exc)) from exc

        inserted = connection.execute(
            text("""
                INSERT INTO community.price_reports (
                    barcode, presentation, format_key, price_clp, region_id,
                    commune, commune_key, store_name, store_key, observed_on,
                    created_at, status, reporter_hash
                )
                VALUES (
                    :barcode, :presentation, :format_key, :price_clp, :region_id,
                    :commune, :commune_key, :store_name, :store_key, :observed_on,
                    :created_at, 'active', :reporter_hash
                )
                ON CONFLICT (
                    reporter_hash, barcode, format_key, region_id,
                    commune_key, COALESCE(store_key, ''), observed_on
                ) DO NOTHING
                RETURNING created_at
            """),
            {
                "barcode": validated.barcode,
                "presentation": validated.presentation,
                "format_key": validated.format_key,
                "price_clp": validated.price_clp,
                "region_id": validated.region_id,
                "commune": validated.commune,
                "commune_key": validated.commune_key,
                "store_name": validated.store_name,
                "store_key": validated.store_key,
                "observed_on": validated.observed_on,
                "created_at": recorded_at,
                "reporter_hash": validated.reporter_hash,
            },
        ).scalar_one_or_none()

    if inserted is None:
        raise HTTPException(
            409,
            "Ya se registró un aporte desde esta conexión para este producto, formato, lugar y fecha.",
        )

    return PriceReportOut(
        barcode=validated.barcode,
        presentation=validated.presentation,
        format_key=validated.format_key,
        price_clp=validated.price_clp,
        region_id=validated.region_id,
        commune=validated.commune,
        store_name=validated.store_name,
        observed_on=validated.observed_on,
        recorded_at=inserted,
    )


def _fetch_active_reports(
    engine: Engine,
    *,
    barcode: str,
    reference_date: date,
    region_id: int | None = None,
) -> list[ReportRecord]:
    window_start = reference_date - timedelta(days=WINDOW_DAYS)
    params: dict[str, object] = {
        "barcode": barcode,
        "window_start": window_start,
        "window_end": reference_date,
    }
    region_clause = ""
    if region_id is not None:
        region_clause = "AND region_id = :region_id"
        params["region_id"] = region_id

    with engine.connect() as connection:
        rows = connection.execute(
            text(f"""
                SELECT id, barcode, presentation, format_key, price_clp, region_id,
                       commune, commune_key, store_name, store_key, observed_on,
                       created_at, status, reporter_hash
                FROM community.price_reports
                WHERE barcode = :barcode
                  {region_clause}
                  AND status = 'active'
                  AND observed_on BETWEEN :window_start AND :window_end
            """),
            params,
        ).mappings().all()
    return [_row_to_record(row) for row in rows]


def read_region_price_summary(
    engine: Engine,
    *,
    barcode: str,
    region_id: int,
    presentation: str | None = None,
    reference_date: date | None = None,
) -> PriceSummaryOut:
    ref = reference_date or today_chile()
    if presentation and presentation.strip():
        try:
            normalize_presentation(presentation)
        except DomainValidationError as exc:
            raise HTTPException(422, str(exc)) from exc
    records = _fetch_active_reports(engine, barcode=barcode, reference_date=ref, region_id=region_id)
    summary = summarize_region_prices(
        records,
        barcode=barcode,
        region_id=region_id,
        reference_date=ref,
        presentation=presentation,
    )
    return PriceSummaryOut(
        barcode=summary.barcode,
        region_id=summary.region_id,
        status=summary.status,
        window_days=summary.window_days,
        min_reporters=summary.min_reporters,
        period_start=summary.period_start,
        period_end=summary.period_end,
        total_reporters_in_region=summary.total_reporters_in_region,
        formats=[_format_out(item) for item in summary.formats],
    )


def read_barcode_prices(
    engine: Engine,
    *,
    barcode: str,
    region_id: int | None = None,
    presentation: str | None = None,
    reference_date: date | None = None,
) -> BarcodePricesOut:
    ref = reference_date or today_chile()
    if presentation and presentation.strip():
        try:
            normalize_presentation(presentation)
        except DomainValidationError as exc:
            raise HTTPException(422, str(exc)) from exc
    records = _fetch_active_reports(engine, barcode=barcode, reference_date=ref, region_id=region_id)
    overview = list_barcode_prices(
        records,
        barcode=barcode,
        reference_date=ref,
        region_id=region_id,
        presentation=presentation,
    )
    return BarcodePricesOut(
        barcode=overview.barcode,
        window_days=overview.window_days,
        min_reporters=overview.min_reporters,
        period_start=overview.period_start,
        period_end=overview.period_end,
        insufficient_groups=overview.insufficient_groups,
        groups=[_format_out(item) for item in overview.groups],
    )
