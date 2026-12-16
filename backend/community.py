"""Pure domain logic for voluntary community price reports and aggregated medians."""

from __future__ import annotations

import hashlib
import hmac
import re
import unicodedata
from collections import Counter, defaultdict
from collections.abc import Iterable
from dataclasses import dataclass
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal, InvalidOperation
from ipaddress import IPv6Address, IPv6Network, ip_address
from typing import Literal

from .seasonality import median_clp

WINDOW_DAYS = 30
MIN_REPORTERS = 5
MIN_PRICE_CLP = 50
MAX_PRICE_CLP = 500_000
MIN_UNIT_DENSITY_CLP = 10
MAX_UNIT_DENSITY_CLP = 1_000_000
MAX_COHORT_MULTIPLIER = 20
MIN_COHORT_DIVISOR = 10

BARCODE_RE = re.compile(r"^([0-9]{8}|[0-9]{12,14})$")
FORMAT_RE = re.compile(
    r"^(?:(?:pack\s+)?(?P<pack>[1-9][0-9]{0,2})\s*[x×]\s*)?"
    r"(?P<amount>[0-9]+(?:[.,][0-9]+)?)\s*(?P<unit>[a-zA-ZáéíóúÁÉÍÓÚñÑ.]+)$"
)
THOUSANDS_RE = re.compile(r"^[1-9][0-9]{0,2}(?:\.[0-9]{3})+$")
CHILE_TZ = timezone(timedelta(hours=-3))

UNIT_RULES: dict[str, tuple[str, int]] = {
    "g": ("g", 1),
    "gr": ("g", 1),
    "grs": ("g", 1),
    "gramo": ("g", 1),
    "gramos": ("g", 1),
    "kg": ("g", 1000),
    "kilo": ("g", 1000),
    "kilos": ("g", 1000),
    "kilogramo": ("g", 1000),
    "kilogramos": ("g", 1000),
    "ml": ("ml", 1),
    "cc": ("ml", 1),
    "mililitro": ("ml", 1),
    "mililitros": ("ml", 1),
    "l": ("ml", 1000),
    "lt": ("ml", 1000),
    "lts": ("ml", 1000),
    "litro": ("ml", 1000),
    "litros": ("ml", 1000),
    "u": ("unit", 1),
    "un": ("unit", 1),
    "und": ("unit", 1),
    "unid": ("unit", 1),
    "unidad": ("unit", 1),
    "unidades": ("unit", 1),
}

SummaryStatus = Literal["available", "insufficient_sample", "no_reports"]


class DomainValidationError(ValueError):
    """Raised when a community price report fails business validation."""


@dataclass(frozen=True)
class NormalizedPresentation:
    display: str
    canonical_label: str
    format_key: str
    measure: str | None
    total_amount: int | None


@dataclass(frozen=True)
class ValidatedReport:
    barcode: str
    presentation: str
    format_key: str
    price_clp: int
    region_id: int
    commune: str
    commune_key: str
    store_name: str | None
    store_key: str | None
    observed_on: date
    reporter_hash: str


@dataclass(frozen=True)
class ReportRecord:
    id: int
    barcode: str
    presentation: str
    format_key: str
    price_clp: int
    region_id: int
    commune: str
    commune_key: str
    store_name: str | None
    store_key: str | None
    observed_on: date
    created_at: datetime
    status: str
    reporter_hash: str


@dataclass(frozen=True)
class PlacePriceAggregate:
    name: str
    reporters: int
    median_clp: int
    low_central_clp: int
    high_central_clp: int
    last_observed_on: date
    updated_at: datetime


@dataclass(frozen=True)
class FormatPriceAggregate:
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
    communes: list[PlacePriceAggregate]
    stores: list[PlacePriceAggregate]


@dataclass(frozen=True)
class RegionPriceSummary:
    barcode: str
    region_id: int
    status: SummaryStatus
    window_days: int
    min_reporters: int
    period_start: date
    period_end: date
    total_reporters_in_region: int
    formats: list[FormatPriceAggregate]


@dataclass(frozen=True)
class BarcodePricesOverview:
    barcode: str
    window_days: int
    min_reporters: int
    period_start: date
    period_end: date
    insufficient_groups: int
    groups: list[FormatPriceAggregate]


def today_chile() -> date:
    return datetime.now(CHILE_TZ).date()


def _fold_ascii(text: str) -> str:
    decomposed = unicodedata.normalize("NFD", text.lower())
    return "".join(ch for ch in decomposed if unicodedata.category(ch) != "Mn")


def pseudonymize_client(client_ip: str, secret: str) -> str:
    clean_secret = secret.strip()
    if len(clean_secret) < 16:
        raise ValueError("El secreto HMAC debe tener al menos 16 caracteres.")
    raw = client_ip.strip()
    canonical: str
    try:
        parsed = ip_address(raw)
        if isinstance(parsed, IPv6Address):
            if parsed.ipv4_mapped is not None:
                canonical = f"v4:{parsed.ipv4_mapped}"
            else:
                prefix = IPv6Network((parsed, 64), strict=False)
                canonical = f"v6:{prefix.network_address}/64"
        else:
            canonical = f"v4:{parsed}"
    except ValueError:
        if not raw:
            raise ValueError("Identificador de cliente vacío.") from None
        canonical = f"local:{raw.lower()}"
    return hmac.new(clean_secret.encode("utf-8"), canonical.encode("utf-8"), hashlib.sha256).hexdigest()


def _canonical_unit_label(measure: str, amount: int, pack: int) -> str:
    if measure == "g":
        single = f"{amount // 1000} kg" if amount >= 1000 and amount % 1000 == 0 else f"{amount} g"
    elif measure == "ml":
        single = f"{amount // 1000} L" if amount >= 1000 and amount % 1000 == 0 else f"{amount} ml"
    else:
        single = "1 unidad" if amount == 1 else f"{amount} unidades"
    return f"{pack} × {single}" if pack > 1 else single


def normalize_presentation(raw: str) -> NormalizedPresentation:
    clean = " ".join(raw.split())
    if not 1 <= len(clean) <= 80:
        raise DomainValidationError("Indica una presentación válida de hasta 80 caracteres.")
    match = FORMAT_RE.match(clean)
    if match:
        unit_token = _fold_ascii(match.group("unit").rstrip("."))
        rule = UNIT_RULES.get(unit_token)
        if rule is not None:
            measure, factor = rule
            pack = int(match.group("pack") or "1")
            amount_token = match.group("amount")
            if factor == 1 and THOUSANDS_RE.match(amount_token):
                value = Decimal(amount_token.replace(".", ""))
            else:
                try:
                    value = Decimal(amount_token.replace(",", "."))
                except InvalidOperation:
                    value = Decimal(-1)
            scaled = value * factor
            if scaled > 0 and scaled == scaled.to_integral_value():
                item_amount = int(scaled)
                total_amount = pack * item_amount
                if 1 <= total_amount <= 1_000_000:
                    key = (
                        f"{pack}x:{measure}:{item_amount}"
                        if pack > 1
                        else f"{measure}:{item_amount}"
                    )
                    label = _canonical_unit_label(measure, item_amount, pack)
                    return NormalizedPresentation(
                        display=clean,
                        canonical_label=label,
                        format_key=key,
                        measure=measure,
                        total_amount=total_amount,
                    )
    folded = " ".join(_fold_ascii(clean).split())
    if not any(ch.isalnum() for ch in folded):
        raise DomainValidationError("Indica una presentación descriptiva (ej. 200 g o 1 L).")
    return NormalizedPresentation(
        display=clean,
        canonical_label=clean,
        format_key=f"text:{folded}"[:80],
        measure=None,
        total_amount=None,
    )


def normalize_place(raw: str, *, field_label: str, max_length: int) -> tuple[str, str]:
    clean = " ".join(raw.split())
    if not 2 <= len(clean) <= max_length or not any(ch.isalpha() for ch in clean):
        raise DomainValidationError(
            f"Ingresa {field_label} válido de 2 a {max_length} caracteres."
        )
    folded = " ".join(_fold_ascii(clean).split())
    return clean, folded


def central_range_clp(values: list[int]) -> tuple[int, int]:
    if not values:
        raise ValueError("Se requiere al menos un precio para calcular el rango central.")
    ordered = sorted(values)
    if len(ordered) == 1:
        return ordered[0], ordered[0]
    mid = len(ordered) // 2
    lower = ordered[:mid]
    upper = ordered[(len(ordered) + 1) // 2 :]
    return median_clp(lower), median_clp(upper)


def check_contextual_outlier(price_clp: int, cohort_prices: list[int]) -> None:
    if len(cohort_prices) < MIN_REPORTERS:
        return
    cohort_median = median_clp(cohort_prices)
    if (
        price_clp > MAX_COHORT_MULTIPLIER * cohort_median
        or price_clp * MIN_COHORT_DIVISOR < cohort_median
    ):
        raise DomainValidationError(
            "El precio difiere excesivamente de las observaciones vigentes para esta presentación. "
            "Revisa la cantidad del envase y los dígitos en pesos."
        )


def validate_report(
    *,
    barcode: str,
    presentation: str,
    price_clp: int,
    region_id: int,
    commune: str,
    store_name: str | None,
    observed_on: date,
    consent: bool,
    reporter_hash: str,
    today: date,
    cohort_prices: list[int] | None = None,
) -> ValidatedReport:
    clean_code = barcode.strip()
    if not BARCODE_RE.match(clean_code):
        raise DomainValidationError("El código de barras debe tener 8, 12, 13 o 14 dígitos.")
    if not consent:
        raise DomainValidationError(
            "Debes confirmar tu consentimiento explícito para compartir el precio observado."
        )
    if not 1 <= region_id <= 16:
        raise DomainValidationError("Selecciona una región válida de Chile.")
    if observed_on > today:
        raise DomainValidationError("La fecha observada no puede ser futura.")
    if (today - observed_on).days > WINDOW_DAYS:
        raise DomainValidationError(
            f"Solo se reciben precios observados en los últimos {WINDOW_DAYS} días."
        )
    if isinstance(price_clp, bool) or not isinstance(price_clp, int):
        raise DomainValidationError("Ingresa un precio entero en pesos chilenos (CLP).")
    if not MIN_PRICE_CLP <= price_clp <= MAX_PRICE_CLP:
        raise DomainValidationError(
            f"Ingresa un precio minorista entre ${MIN_PRICE_CLP} y ${MAX_PRICE_CLP:,} CLP.".replace(",", ".")
        )

    fmt = normalize_presentation(presentation)
    if fmt.measure in ("g", "ml") and fmt.total_amount:
        per_kilo_or_liter = (price_clp * 1000) / fmt.total_amount
        if not MIN_UNIT_DENSITY_CLP <= per_kilo_or_liter <= MAX_UNIT_DENSITY_CLP:
            raise DomainValidationError(
                "El precio no guarda relación plausible con la cantidad indicada en la presentación."
            )

    clean_commune, commune_key = normalize_place(
        commune, field_label="una comuna", max_length=80
    )
    clean_store: str | None = None
    store_key: str | None = None
    if store_name is not None and store_name.strip():
        clean_store, store_key = normalize_place(
            store_name, field_label="un establecimiento", max_length=120
        )

    if len(reporter_hash) != 64 or any(ch not in "0123456789abcdef" for ch in reporter_hash):
        raise ValueError("Identificador seudónimo inválido.")

    if cohort_prices:
        check_contextual_outlier(price_clp, cohort_prices)

    return ValidatedReport(
        barcode=clean_code,
        presentation=fmt.display,
        format_key=fmt.format_key,
        price_clp=price_clp,
        region_id=region_id,
        commune=clean_commune,
        commune_key=commune_key,
        store_name=clean_store,
        store_key=store_key,
        observed_on=observed_on,
        reporter_hash=reporter_hash,
    )


def latest_per_reporter(records: Iterable[ReportRecord]) -> list[ReportRecord]:
    by_reporter: dict[str, ReportRecord] = {}
    for record in records:
        previous = by_reporter.get(record.reporter_hash)
        if previous is None or (
            record.observed_on,
            record.created_at,
            record.id,
        ) > (
            previous.observed_on,
            previous.created_at,
            previous.id,
        ):
            by_reporter[record.reporter_hash] = record
    return list(by_reporter.values())


def _most_common_label(labels: Iterable[str]) -> str:
    counts = Counter(labels)
    return min(counts, key=lambda item: (-counts[item], item.lower()))


def _aggregate_places(
    records: list[ReportRecord],
    *,
    key_attr: str,
    name_attr: str,
) -> list[PlacePriceAggregate]:
    grouped: dict[str, list[ReportRecord]] = defaultdict(list)
    for record in records:
        place_key = getattr(record, key_attr)
        if place_key:
            grouped[place_key].append(record)

    aggregates: list[PlacePriceAggregate] = []
    for entries in grouped.values():
        deduped = latest_per_reporter(entries)
        if len(deduped) < MIN_REPORTERS:
            continue
        prices = [r.price_clp for r in deduped]
        low_c, high_c = central_range_clp(prices)
        name = _most_common_label(getattr(r, name_attr) for r in deduped if getattr(r, name_attr))
        aggregates.append(PlacePriceAggregate(
            name=name,
            reporters=len(deduped),
            median_clp=median_clp(prices),
            low_central_clp=low_c,
            high_central_clp=high_c,
            last_observed_on=max(r.observed_on for r in deduped),
            updated_at=max(r.created_at for r in deduped),
        ))
    aggregates.sort(key=lambda item: (item.median_clp, -item.reporters, item.name.lower()))
    return aggregates


def _build_format_aggregate(region_id: int, format_key: str, records: list[ReportRecord]) -> FormatPriceAggregate | None:
    deduped = latest_per_reporter(records)
    if len(deduped) < MIN_REPORTERS:
        return None
    prices = [r.price_clp for r in deduped]
    low_c, high_c = central_range_clp(prices)
    sample_norm = normalize_presentation(deduped[0].presentation)
    presentation_label = (
        sample_norm.canonical_label
        if not format_key.startswith("text:")
        else _most_common_label(r.presentation for r in deduped)
    )
    return FormatPriceAggregate(
        region_id=region_id,
        presentation=presentation_label,
        format_key=format_key,
        reporters=len(deduped),
        median_clp=median_clp(prices),
        low_central_clp=low_c,
        high_central_clp=high_c,
        first_observed_on=min(r.observed_on for r in deduped),
        last_observed_on=max(r.observed_on for r in deduped),
        updated_at=max(r.created_at for r in deduped),
        communes=_aggregate_places(records, key_attr="commune_key", name_attr="commune"),
        stores=_aggregate_places(records, key_attr="store_key", name_attr="store_name"),
    )


def _filter_active_window(
    records: Iterable[ReportRecord],
    *,
    barcode: str,
    reference_date: date,
    region_id: int | None = None,
    format_key: str | None = None,
) -> tuple[date, list[ReportRecord]]:
    period_start = reference_date - timedelta(days=WINDOW_DAYS)
    valid = [
        r for r in records
        if r.barcode == barcode
        and r.status == "active"
        and period_start <= r.observed_on <= reference_date
        and (region_id is None or r.region_id == region_id)
        and (format_key is None or r.format_key == format_key)
    ]
    return period_start, valid


def summarize_region_prices(
    records: Iterable[ReportRecord],
    *,
    barcode: str,
    region_id: int,
    reference_date: date,
    presentation: str | None = None,
) -> RegionPriceSummary:
    target_format = normalize_presentation(presentation).format_key if presentation and presentation.strip() else None
    period_start, valid = _filter_active_window(
        records,
        barcode=barcode,
        reference_date=reference_date,
        region_id=region_id,
        format_key=target_format,
    )
    total_reporters = len({r.reporter_hash for r in valid})
    by_format: dict[str, list[ReportRecord]] = defaultdict(list)
    for record in valid:
        by_format[record.format_key].append(record)

    formats: list[FormatPriceAggregate] = []
    for fmt_key, entries in by_format.items():
        aggregate = _build_format_aggregate(region_id, fmt_key, entries)
        if aggregate is not None:
            formats.append(aggregate)
    formats.sort(key=lambda item: (-item.reporters, item.median_clp, item.presentation.lower()))

    if formats:
        status: SummaryStatus = "available"
    elif total_reporters > 0:
        status = "insufficient_sample"
    else:
        status = "no_reports"

    return RegionPriceSummary(
        barcode=barcode,
        region_id=region_id,
        status=status,
        window_days=WINDOW_DAYS,
        min_reporters=MIN_REPORTERS,
        period_start=period_start,
        period_end=reference_date,
        total_reporters_in_region=total_reporters,
        formats=formats,
    )


def list_barcode_prices(
    records: Iterable[ReportRecord],
    *,
    barcode: str,
    reference_date: date,
    region_id: int | None = None,
    presentation: str | None = None,
) -> BarcodePricesOverview:
    target_format = normalize_presentation(presentation).format_key if presentation and presentation.strip() else None
    period_start, valid = _filter_active_window(
        records,
        barcode=barcode,
        reference_date=reference_date,
        region_id=region_id,
        format_key=target_format,
    )
    grouped: dict[tuple[int, str], list[ReportRecord]] = defaultdict(list)
    for record in valid:
        grouped[(record.region_id, record.format_key)].append(record)

    groups: list[FormatPriceAggregate] = []
    insufficient = 0
    for (reg_id, fmt_key), entries in sorted(grouped.items()):
        aggregate = _build_format_aggregate(reg_id, fmt_key, entries)
        if aggregate is not None:
            groups.append(aggregate)
        else:
            insufficient += 1

    groups.sort(key=lambda item: (item.region_id, -item.reporters, item.median_clp, item.presentation.lower()))
    return BarcodePricesOverview(
        barcode=barcode,
        window_days=WINDOW_DAYS,
        min_reporters=MIN_REPORTERS,
        period_start=period_start,
        period_end=reference_date,
        insufficient_groups=insufficient,
        groups=groups,
    )



def example_summary():
    """Fixed fixtures never enter the reports repository."""
    day = date(2026, 12, 7)
    prices = [1890, 1990, 1990, 2000, 2090, 2190, 15000]
    records = [
        ReportRecord(id=i, barcode="demo", presentation="200 g", format_key="g:200",
                     price_clp=price, region_id=13, commune="Santiago", commune_key="santiago",
                     store_name=None, store_key=None, observed_on=day,
                     created_at=datetime(2026, 12, 7, tzinfo=CHILE_TZ), status="active",
                     reporter_hash=str(i))
        for i, price in enumerate(prices)
    ]
    summary = summarize_region_prices(records, barcode="demo", region_id=13, reference_date=day)
    return {"prices": prices, "minimum": summary.min_reporters, "result": summary.formats[0]}
