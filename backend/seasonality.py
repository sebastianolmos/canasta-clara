"""Pure seasonal price comparison across equivalent ISO weeks."""

from collections import defaultdict
from collections.abc import Iterable
from dataclasses import dataclass
from datetime import date, timedelta
from typing import Literal

MAX_HISTORY_WEEKS = 260
MIN_YEARS_PER_WEEK = 2
MIN_COMPARABLE_WEEKS = 12
MIN_YEAR_WEEKS = 8
MIN_SAVINGS_PERCENT = 10
MAX_CHEAPEST_WEEKS = 4

SeasonalityStatus = Literal["insufficient_data", "no_relevant_difference", "seasonal_pattern"]


@dataclass(frozen=True)
class SeasonalWeek:
    iso_week: int
    reference_monday: date
    median_clp: int
    below_annual_percent: int
    observations: int
    years: list[int]


@dataclass(frozen=True)
class Seasonality:
    status: SeasonalityStatus
    min_comparable_weeks: int
    min_years_per_week: int
    observations: int
    comparable_weeks: int
    years: list[int]
    annual_median_clp: int | None
    reference_iso_week: int
    reference_median_clp: int | None
    cheapest_weeks: list[SeasonalWeek]


def median_clp(values: list[int]) -> int:
    if not values:
        raise ValueError("Se requiere al menos un precio para calcular la mediana.")
    ordered = sorted(values)
    mid = len(ordered) // 2
    if len(ordered) % 2:
        return ordered[mid]
    return (ordered[mid - 1] + ordered[mid] + 1) // 2


def _at_least_cheaper(baseline: int, value: int) -> bool:
    return (baseline - value) * 100 >= MIN_SAVINGS_PERCENT * baseline


def analyze_seasonality(
    observations: Iterable[tuple[date, int]], reference_week: date,
) -> Seasonality:
    if reference_week.weekday() != 0:
        raise ValueError("La semana de referencia debe ser lunes.")
    history_start = reference_week - timedelta(weeks=MAX_HISTORY_WEEKS - 1)
    by_week: dict[int, dict[int, tuple[date, int]]] = defaultdict(dict)
    by_year: dict[int, list[int]] = defaultdict(list)

    for week_start, mean_clp in observations:
        if week_start.weekday() != 0 or mean_clp <= 0:
            raise ValueError("Cada observación semanal requiere un lunes y un precio positivo.")
        if not history_start <= week_start <= reference_week:
            continue
        iso_year, iso_week, _ = week_start.isocalendar()
        if iso_year in by_week[iso_week]:
            raise ValueError("Semana duplicada en la serie.")
        by_week[iso_week][iso_year] = (week_start, mean_clp)
        by_year[iso_year].append(mean_clp)

    total_observations = sum(len(prices) for prices in by_year.values())
    years = sorted(by_year)
    year_medians = {
        year: median_clp(prices)
        for year, prices in by_year.items() if len(prices) >= MIN_YEAR_WEEKS
    }
    comparable = {
        week: entries
        for week, entries in sorted(by_week.items()) if len(entries) >= MIN_YEARS_PER_WEEK
    }
    reference_iso_week = reference_week.isocalendar().week

    if len(comparable) < MIN_COMPARABLE_WEEKS or len(year_medians) < MIN_YEARS_PER_WEEK:
        return Seasonality(
            status="insufficient_data",
            min_comparable_weeks=MIN_COMPARABLE_WEEKS,
            min_years_per_week=MIN_YEARS_PER_WEEK,
            observations=total_observations,
            comparable_weeks=len(comparable),
            years=years,
            annual_median_clp=None,
            reference_iso_week=reference_iso_week,
            reference_median_clp=None,
            cheapest_weeks=[],
        )

    weekly_medians = {
        week: median_clp([price for _, price in entries.values()])
        for week, entries in comparable.items()
    }
    annual_median = median_clp(list(weekly_medians.values()))
    reference_median = weekly_medians.get(reference_iso_week)

    candidates: list[SeasonalWeek] = []
    for week, entries in comparable.items():
        med = weekly_medians[week]
        repeated = sum(
            year in year_medians and _at_least_cheaper(year_medians[year], price)
            for year, (_, price) in entries.items()
        )
        if _at_least_cheaper(annual_median, med) and repeated >= MIN_YEARS_PER_WEEK:
            below_pct = (2 * (annual_median - med) * 100 + annual_median) // (2 * annual_median)
            week_years = sorted(entries)
            candidates.append(SeasonalWeek(
                iso_week=week,
                reference_monday=max(ws for ws, _ in entries.values()),
                median_clp=med,
                below_annual_percent=below_pct,
                observations=len(week_years),
                years=week_years,
            ))

    candidates.sort(key=lambda item: (item.median_clp, -item.observations, item.iso_week))
    cheapest = candidates[:MAX_CHEAPEST_WEEKS]
    return Seasonality(
        status="seasonal_pattern" if cheapest else "no_relevant_difference",
        min_comparable_weeks=MIN_COMPARABLE_WEEKS,
        min_years_per_week=MIN_YEARS_PER_WEEK,
        observations=total_observations,
        comparable_weeks=len(comparable),
        years=years,
        annual_median_clp=annual_median,
        reference_iso_week=reference_iso_week,
        reference_median_clp=reference_median,
        cheapest_weeks=cheapest,
    )
