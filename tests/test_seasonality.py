import csv
import gzip
import unittest
from collections import defaultdict
from datetime import date
from pathlib import Path

from backend.seasonality import (
    MAX_HISTORY_WEEKS,
    analyze_seasonality,
    median_clp,
)

DATA = Path(__file__).resolve().parents[1] / "data"


class SeasonalityTests(unittest.TestCase):
    def test_median_clp_integer_rounding(self):
        self.assertEqual(median_clp([900]), 900)
        self.assertEqual(median_clp([1890, 1990, 1990, 2000, 2090, 2190, 15000]), 2000)
        self.assertEqual(median_clp([600, 500]), 550)
        self.assertEqual(median_clp([500, 535]), 518)
        with self.assertRaises(ValueError):
            median_clp([])

    def test_repeated_seasonal_pattern_and_tie_order(self):
        # Weeks 1..4 are cheap in both 2025 ($800) and 2026 ($900) -> median $850.
        # Weeks 5..12 are $1.000 in 2025 and $1.200 in 2026 -> median $1.100 (annual median).
        # Week 2 also has 2024 ($850), tying at $850 with 3 observations instead of 2.
        obs = [(date.fromisocalendar(2024, 2, 1), 850)]
        for week in range(1, 13):
            obs.append((date.fromisocalendar(2025, week, 1), 800 if week <= 4 else 1000))
            obs.append((date.fromisocalendar(2026, week, 1), 900 if week <= 4 else 1200))
        # Add 7 more weeks in 2024 at $1.100 so 2024 has >= 8 weeks and weeks 5..11 stay at $1.100.
        for week in range(5, 12):
            obs.append((date.fromisocalendar(2024, week, 1), 1100))

        reference = date.fromisocalendar(2026, 12, 1)
        result = analyze_seasonality(obs, reference)
        self.assertEqual(result.status, "seasonal_pattern")
        self.assertEqual(result.observations, 32)
        self.assertEqual(result.comparable_weeks, 12)
        self.assertEqual(result.years, [2024, 2025, 2026])
        self.assertEqual(result.annual_median_clp, 1100)
        self.assertEqual(result.reference_iso_week, 12)
        self.assertEqual(result.reference_median_clp, 1100)
        self.assertEqual([w.iso_week for w in result.cheapest_weeks], [2, 1, 3, 4])
        best = result.cheapest_weeks[0]
        self.assertEqual(best.median_clp, 850)
        self.assertEqual(best.below_annual_percent, 23)
        self.assertEqual(best.observations, 3)
        self.assertEqual(best.years, [2024, 2025, 2026])
        self.assertEqual(best.reference_monday, date.fromisocalendar(2026, 2, 1))

    def test_insufficient_coverage_cases(self):
        ref = date(2026, 12, 7)
        empty = analyze_seasonality([], ref)
        self.assertEqual(empty.status, "insufficient_data")
        self.assertEqual((empty.observations, empty.comparable_weeks, empty.years), (0, 0, []))
        self.assertEqual(empty.cheapest_weeks, [])

        single = analyze_seasonality([(ref, 1100)], ref)
        self.assertEqual(single.status, "insufficient_data")
        self.assertEqual((single.observations, single.comparable_weeks), (1, 0))

        one_year = [(date.fromisocalendar(2026, w, 1), 500 if w < 10 else 1500) for w in range(1, 51)]
        self.assertEqual(analyze_seasonality(one_year, ref).status, "insufficient_data")

        eleven_weeks = [
            (date.fromisocalendar(year, w, 1), 600 if w <= 3 else 1200)
            for year in (2025, 2026) for w in range(1, 12)
        ]
        under = analyze_seasonality(eleven_weeks, ref)
        self.assertEqual((under.status, under.comparable_weeks), ("insufficient_data", 11))

        twelve_weeks = eleven_weeks + [
            (date.fromisocalendar(2025, 12, 1), 1200),
            (date.fromisocalendar(2026, 12, 1), 1200),
        ]
        enough = analyze_seasonality(twelve_weeks, ref)
        self.assertEqual((enough.status, enough.comparable_weeks), ("seasonal_pattern", 12))

        # Observations outside [ref - 259 weeks, ref] are ignored; ISO week 53 is handled.
        future_and_ancient = twelve_weeks + [
            (date(2026, 12, 14), 100),
            (date.fromisocalendar(2020, 1, 1), 100),
        ]
        bounded = analyze_seasonality(future_and_ancient, ref)
        self.assertEqual(bounded.observations, 24)
        self.assertEqual(MAX_HISTORY_WEEKS, 260)

        w53_ref = date(2026, 12, 28)
        w53_result = analyze_seasonality(twelve_weeks + [(w53_ref, 1200)], w53_ref)
        self.assertEqual(w53_result.reference_iso_week, 53)
        self.assertIsNone(w53_result.reference_median_clp)

        with self.assertRaises(ValueError):
            analyze_seasonality([], date(2026, 12, 8))
        with self.assertRaises(ValueError):
            analyze_seasonality([(date(2026, 12, 8), 1000)], ref)
        with self.assertRaises(ValueError):
            analyze_seasonality([(ref, 0)], ref)
        with self.assertRaises(ValueError):
            analyze_seasonality([(ref, 1000), (ref, 1100)], ref)

    def test_no_relevant_difference_and_inflation_guard(self):
        ref = date(2026, 12, 7)
        flat = [
            (date.fromisocalendar(year, w, 1), 1940 + (w % 4) * 30)
            for year in (2025, 2026) for w in range(1, 16)
        ]
        flat_res = analyze_seasonality(flat, ref)
        self.assertEqual(flat_res.status, "no_relevant_difference")
        self.assertEqual(flat_res.cheapest_weeks, [])
        self.assertIsNotNone(flat_res.annual_median_clp)

        # Pure step inflation between 2024 ($1.000) and 2025–2026 ($2.000) with 2026 incomplete:
        # weeks 13..15 have raw median $1.500 vs $2.000, but were never cheap within any year.
        inflation_only = (
            [(date.fromisocalendar(2024, w, 1), 1000) for w in range(1, 16)]
            + [(date.fromisocalendar(2025, w, 1), 2000) for w in range(1, 16)]
            + [(date.fromisocalendar(2026, w, 1), 2000) for w in range(1, 13)]
        )
        guarded = analyze_seasonality(inflation_only, ref)
        self.assertEqual(guarded.status, "no_relevant_difference")
        self.assertEqual(guarded.annual_median_clp, 2000)
        self.assertEqual(guarded.cheapest_weeks, [])

    @unittest.skipUnless((DATA / "prices.csv.gz").is_file(), "Optional historical data")
    def test_real_odepa_historical_series(self):
        with (DATA / "markets.csv").open(encoding="utf8") as f:
            markets = {
                int(r["id"]): r["channel"]
                for r in csv.DictReader(f)
                if int(r["region_id"]) == 13 and r["sector"] == "Centro"
                and r["channel"] != "Mercado Mayorista"
            }
        wanted = {
            ("Limón|Sin especificar|1a amarillo", "$/kilo"),
            ("Tomate|Larga vida|Primera", "$/kilo"),
            ("Marraqueta", "$/kilo"),
            ("Damasco|Modesto|Primera", "$/kilo"),
            ("Huevo blanco extra grande (extra)", "$/bandeja 20 unidades"),
        }
        with (DATA / "products.csv").open(encoding="utf8") as f:
            products = {
                int(r["id"]): (r["description"], r["unit"])
                for r in csv.DictReader(f)
                if (r["description"], r["unit"]) in wanted and int(r["pack"]) <= int(r["amount"])
            }
        series: dict[tuple[str, str], list[tuple[date, int]]] = defaultdict(list)
        with gzip.open(DATA / "prices.csv.gz", "rt", encoding="utf8") as f:
            for row in csv.DictReader(f):
                market_id = int(row["market_id"])
                product_id = int(row["product_id"])
                if market_id in markets and product_id in products:
                    series[(products[product_id][0], markets[market_id])].append(
                        (date.fromisoformat(row["week_start"]), int(row["mean_clp"]))
                    )

        ref = date(2026, 12, 7)
        lemon = analyze_seasonality(series[("Limón|Sin especificar|1a amarillo", "Feria libre")], ref)
        self.assertEqual(lemon.status, "seasonal_pattern")
        self.assertEqual((lemon.observations, lemon.comparable_weeks), (149, 51))
        self.assertEqual(lemon.annual_median_clp, 820)
        self.assertEqual(lemon.cheapest_weeks[0].iso_week, 32)
        self.assertEqual(lemon.cheapest_weeks[0].median_clp, 533)

        tomato_fair = analyze_seasonality(series[("Tomate|Larga vida|Primera", "Feria libre")], ref)
        self.assertEqual(tomato_fair.status, "seasonal_pattern")
        self.assertEqual(tomato_fair.cheapest_weeks[0].iso_week, 8)
        self.assertEqual(tomato_fair.cheapest_weeks[0].median_clp, 1000)

        tomato_super = analyze_seasonality(series[("Tomate|Larga vida|Primera", "Supermercado")], ref)
        self.assertEqual(tomato_super.status, "no_relevant_difference")
        self.assertEqual((tomato_super.comparable_weeks, tomato_super.cheapest_weeks), (52, []))

        bread = analyze_seasonality(series[("Marraqueta", "Supermercado")], ref)
        self.assertEqual(bread.status, "no_relevant_difference")

        apricot = analyze_seasonality(series[("Damasco|Modesto|Primera", "Feria libre")], ref)
        self.assertEqual((apricot.status, apricot.comparable_weeks), ("insufficient_data", 1))

        eggs = analyze_seasonality(series[("Huevo blanco extra grande (extra)", "Supermercado")], ref)
        self.assertEqual((eggs.status, eggs.years, eggs.comparable_weeks), ("insufficient_data", [2026], 0))
