import csv
import gzip
import io
import json
import unittest
from decimal import Decimal
from pathlib import Path

from scripts.load import sample_tables
from scripts.prepare import UNITS

DATA = Path(__file__).resolve().parents[1] / "data"


class CatalogTests(unittest.TestCase):
    def test_sample_import(self):
        tables, count = sample_tables(DATA)
        for payload in tables.values():
            self.assertNotIn(b"\r\n", payload)  # Match COPY's LF terminator on all platforms.
        prices = list(csv.DictReader(io.StringIO(tables["prices"].decode())))
        self.assertEqual(count, 88)
        self.assertEqual(len({(p["market_id"], p["product_id"]) for p in prices}), count)
        for row in prices:
            self.assertTrue(0 < int(row["low"]) <= int(row["mean_clp"]) <= int(row["high"]))

    @unittest.skipUnless((DATA / "summary.json").is_file(), "Optional historical data")
    def test_snapshot_size_and_integrity(self):
        summary = json.loads((DATA / "summary.json").read_text(encoding="utf8"))
        with gzip.open(DATA / "prices.csv.gz", "rt") as rows:
            next(rows)
            self.assertEqual(sum(1 for _ in rows), summary["rows"])

    def test_mass_factors_and_pack_sizes(self):
        products = json.loads((DATA / "sample.json").read_text(encoding="utf8"))["items"]
        if (DATA / "products.csv").is_file():
            with (DATA / "products.csv").open(encoding="utf8") as f:
                products.extend(csv.DictReader(f))
        for p in products:
            if p["measure"] != "g":
                self.assertFalse(p["kg_co2e_per_kg"])
        self.assertEqual(UNITS["$/kilo (en saco de 25 kilos)"], ("g", 1000, 25000))

    def test_reference_basket(self):
        sample = json.loads((DATA / "sample.json").read_text(encoding="utf8"))
        items = {p["description"]: p for p in sample["items"] if p["unit"] == "$/kilo"}
        basket = [items[k] for k in ("Papa|Asterix|Primera", "Tomate|Larga vida|Primera",
                                     "Manzana|Fuji royal|Primera")]
        self.assertEqual(sum(p["prices"]["Supermercado"] for p in basket), 6779)
        self.assertEqual(sum(p["prices"]["Feria libre"] for p in basket), 4250)
        self.assertEqual(sum(Decimal(p["kg_co2e_per_kg"]) for p in basket), Decimal("2.98"))
