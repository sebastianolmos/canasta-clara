import unittest
from datetime import date, datetime, timedelta, timezone

from backend.community import (
    DomainValidationError,
    ReportRecord,
    central_range_clp,
    list_barcode_prices,
    normalize_presentation,
    pseudonymize_client,
    summarize_region_prices,
    validate_report,
)

SECRET = "local-test-secret-for-hmac-2026"
CODE = "7800159081409"
REF_DATE = date(2026, 12, 16)


def make_record(
    idx: int,
    price_clp: int,
    *,
    reporter_ip: str | None = None,
    barcode: str = CODE,
    presentation: str = "200 g",
    region_id: int = 13,
    commune: str = "Santiago",
    store_name: str | None = "Supermercado Centro",
    days_ago: int = 2,
    status: str = "active",
    minute_offset: int = 0,
) -> ReportRecord:
    fmt = normalize_presentation(presentation)
    ip = reporter_ip or f"198.51.100.{idx}"
    reporter_hash = pseudonymize_client(ip, SECRET)
    observed = REF_DATE - timedelta(days=days_ago)
    created = datetime(2026, 12, 16, 12, 0, tzinfo=timezone.utc) + timedelta(minutes=minute_offset)
    store_clean = store_name.strip() if store_name else None
    store_key = store_clean.lower() if store_clean else None
    return ReportRecord(
        id=idx,
        barcode=barcode,
        presentation=fmt.display,
        format_key=fmt.format_key,
        price_clp=price_clp,
        region_id=region_id,
        commune=commune,
        commune_key=commune.lower(),
        store_name=store_clean,
        store_key=store_key,
        observed_on=observed,
        created_at=created,
        status=status,
        reporter_hash=reporter_hash,
    )


class CommunityDomainTests(unittest.TestCase):
    def test_pseudonymize_ipv4_and_ipv6_prefix(self):
        h_v4 = pseudonymize_client("198.51.100.25", SECRET)
        self.assertEqual(len(h_v4), 64)
        self.assertEqual(h_v4, pseudonymize_client("::ffff:198.51.100.25", SECRET))
        self.assertNotEqual(h_v4, pseudonymize_client("198.51.100.26", SECRET))
        self.assertNotEqual(h_v4, pseudonymize_client("198.51.100.25", "another-secret-with-16-chars"))

        # Rotating RFC 4941 interface IDs in the same /64 home prefix share one pseudonym.
        h_v6_a = pseudonymize_client("2001:db8:abcd:0012:1111:2222:3333:4444", SECRET)
        h_v6_b = pseudonymize_client("2001:db8:abcd:12:aaaa:bbbb:cccc:dddd", SECRET)
        h_v6_other = pseudonymize_client("2001:db8:abcd:0013::1", SECRET)
        self.assertEqual(h_v6_a, h_v6_b)
        self.assertNotEqual(h_v6_a, h_v6_other)

        with self.assertRaises(ValueError):
            pseudonymize_client("198.51.100.1", "too-short")

    def test_compatible_presentation_normalization(self):
        variants = ["200 g", "200g", "200 gr", "200 gramos", "0,2 kg", "0.2 kg"]
        keys = {normalize_presentation(v).format_key for v in variants}
        self.assertEqual(keys, {"g:200"})
        self.assertEqual(normalize_presentation("200 gr").canonical_label, "200 g")
        self.assertEqual(normalize_presentation("1.000 g").format_key, "g:1000")
        self.assertEqual(normalize_presentation("1 kilo").canonical_label, "1 kg")
        self.assertEqual(normalize_presentation("1,5 L").format_key, "ml:1500")
        self.assertEqual(normalize_presentation("1500 cc").format_key, "ml:1500")
        self.assertNotEqual(
            normalize_presentation("6 x 200 g").format_key,
            normalize_presentation("200 g").format_key,
        )
        self.assertNotEqual(
            normalize_presentation("6 x 200 ml").format_key,
            normalize_presentation("1200 ml").format_key,
        )

    def test_acceptance_median_with_outlier_and_central_range(self):
        prices = [1890, 1990, 1990, 2000, 2090, 2190, 15000]
        presentations = ["200 g", "200g", "200 gr", "0,2 kg", "200 gramos", "200 g", "200 g"]
        records = [
            make_record(i + 1, price, presentation=pres, store_name="Lider Centro" if i < 5 else "Almacén Vecino")
            for i, (price, pres) in enumerate(zip(prices, presentations, strict=True))
        ]
        summary = summarize_region_prices(records, barcode=CODE, region_id=13, reference_date=REF_DATE)
        self.assertEqual(summary.status, "available")
        self.assertEqual(summary.total_reporters_in_region, 7)
        self.assertEqual(len(summary.formats), 1)
        fmt = summary.formats[0]
        self.assertEqual(fmt.presentation, "200 g")
        self.assertEqual(fmt.reporters, 7)
        self.assertEqual(fmt.median_clp, 2000)
        self.assertEqual((fmt.low_central_clp, fmt.high_central_clp), (1990, 2190))

        # Only "Lider Centro" (5 contributors) meets store threshold; "Almacén Vecino" (2) stays private.
        self.assertEqual([s.name for s in fmt.stores], ["Lider Centro"])
        self.assertEqual(fmt.stores[0].reporters, 5)
        self.assertEqual(fmt.stores[0].median_clp, 1990)

    def test_even_count_median_and_central_range(self):
        records = [
            make_record(i + 1, price)
            for i, price in enumerate([1890, 1990, 2000, 2090, 2190, 2290])
        ]
        summary = summarize_region_prices(records, barcode=CODE, region_id=13, reference_date=REF_DATE)
        fmt = summary.formats[0]
        self.assertEqual(fmt.reporters, 6)
        self.assertEqual(fmt.median_clp, 2045)
        self.assertEqual((fmt.low_central_clp, fmt.high_central_clp), (1990, 2190))
        self.assertEqual(central_range_clp([1990, 2000, 2000, 2001, 2050, 2100]), (2000, 2050))

    def test_repeated_expired_rejected_and_below_minimum(self):
        # 4 distinct active reporters in window (reporter 1 submitted twice: older $1.200 and newer $1.900).
        base = [
            make_record(1, 1200, reporter_ip="198.51.100.1", days_ago=10, minute_offset=1),
            make_record(2, 1900, reporter_ip="198.51.100.1", days_ago=3, minute_offset=2),
            make_record(3, 1950, reporter_ip="198.51.100.2", days_ago=5),
            make_record(4, 2000, reporter_ip="198.51.100.3", days_ago=30),  # boundary: 30 days ago is valid
            make_record(5, 2050, reporter_ip="198.51.100.4", days_ago=0),
            # Expired (31 days ago) and rejected should be ignored:
            make_record(6, 990, reporter_ip="198.51.100.5", days_ago=31),
            make_record(7, 990, reporter_ip="198.51.100.6", days_ago=1, status="rejected"),
        ]
        under = summarize_region_prices(base, barcode=CODE, region_id=13, reference_date=REF_DATE)
        self.assertEqual(under.status, "insufficient_sample")
        self.assertEqual(under.total_reporters_in_region, 4)
        self.assertEqual(under.formats, [])

        overview_under = list_barcode_prices(base, barcode=CODE, reference_date=REF_DATE)
        self.assertEqual(overview_under.groups, [])
        self.assertEqual(overview_under.insufficient_groups, 1)

        # Adding a 5th distinct valid contributor reaches quorum; reporter 1 uses $1.900 (not $1.200).
        complete = base + [make_record(8, 2100, reporter_ip="198.51.100.7", days_ago=1)]
        ready = summarize_region_prices(complete, barcode=CODE, region_id=13, reference_date=REF_DATE)
        self.assertEqual(ready.status, "available")
        self.assertEqual(ready.formats[0].reporters, 5)
        # Active prices are [1900, 1950, 2000, 2050, 2100] -> median 2000
        self.assertEqual(ready.formats[0].median_clp, 2000)

    def test_report_validation_and_outliers(self):
        reporter = pseudonymize_client("198.51.100.99", SECRET)
        valid = validate_report(
            barcode=CODE,
            presentation="200 g",
            price_clp=15000,
            region_id=13,
            commune=" Ñuñoa ",
            store_name=" Feria Local ",
            observed_on=REF_DATE,
            consent=True,
            reporter_hash=reporter,
            today=REF_DATE,
            cohort_prices=[1890, 1990, 1990, 2000, 2090, 2190],
        )
        self.assertEqual(valid.format_key, "g:200")
        self.assertEqual((valid.commune, valid.commune_key), ("Ñuñoa", "nunoa"))
        self.assertEqual((valid.store_name, valid.store_key), ("Feria Local", "feria local"))

        # Missing consent, invalid barcode, future/expired dates, out-of-range and extreme cohort outliers fail.
        bad_cases = [
            dict(consent=False),
            dict(barcode="12345"),
            dict(region_id=0),
            dict(observed_on=REF_DATE + timedelta(days=1)),
            dict(observed_on=REF_DATE - timedelta(days=31)),
            dict(price_clp=10),
            dict(price_clp=600_000),
            dict(presentation="10 kg", price_clp=60),  # $6/kg < $10/kg density floor
            dict(price_clp=50_000, cohort_prices=[1890, 1990, 2000, 2090, 2190]),  # > 20x median
            dict(price_clp=150, cohort_prices=[1890, 1990, 2000, 2090, 2190]),  # < 0.1x median
            dict(commune="123"),
        ]
        base_kwargs = dict(
            barcode=CODE,
            presentation="200 g",
            price_clp=1990,
            region_id=13,
            commune="Santiago",
            store_name=None,
            observed_on=REF_DATE,
            consent=True,
            reporter_hash=reporter,
            today=REF_DATE,
        )
        for override in bad_cases:
            with self.subTest(override=override):
                with self.assertRaises(DomainValidationError):
                    validate_report(**{**base_kwargs, **override})


if __name__ == "__main__":
    unittest.main()
