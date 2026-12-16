"""Load a fresh PostgreSQL catalog atomically via psql or a local Docker container."""
import argparse
import csv
import gzip
import io
import json
import shutil
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def sample_tables(data):
    sample = json.loads((data / "sample.json").read_text(encoding="utf8"))
    tables = {}
    for name, fields, records in (
        ("products", "id category description food unit measure amount pack factor kg_co2e_per_kg", sample["items"]),
        ("markets", "id region_id region sector channel", sample["markets"]),
    ):
        buf = io.StringIO()
        writer = csv.DictWriter(buf, fields.split(), extrasaction="ignore", lineterminator="\n")
        writer.writeheader()
        writer.writerows(records)
        tables[name] = buf.getvalue().encode()
    buf = io.StringIO()
    writer = csv.writer(buf, lineterminator="\n")
    writer.writerow("week_start week_end market_id product_id low high mean_clp".split())
    ids = {m["channel"]: m["id"] for m in sample["markets"]}
    rows = 0
    for item in sample["items"]:
        for channel, price in item["prices"].items():
            writer.writerow([sample["week_start"], sample["week_end"], ids[channel],
                             item["id"], *item["ranges"][channel], price])
            rows += 1
    tables["prices"] = buf.getvalue().encode()
    return tables, rows


def load(container, full=False, create_reader=False):
    command = ["psql", "-X", "-v", "ON_ERROR_STOP=1"]
    if container:
        command = ["docker", "exec", "-i", container, *command, "-U", "postgres", "-d", "postgres"]
    data = ROOT / "data"
    if full:
        if not all((data / f).is_file() for f in ("summary.json", "products.csv", "markets.csv", "prices.csv.gz")):
            raise SystemExit("Prepare the full catalog first: python scripts/prepare.py --download")
        summary = json.loads((data / "summary.json").read_text(encoding="utf8"))
        rows = int(summary["rows"])
    else:
        tables, rows = sample_tables(data)
    with subprocess.Popen(command, stdin=subprocess.PIPE) as process:
        pipe = process.stdin
        try:
            pipe.write(b"BEGIN;\nSET client_encoding='UTF8';\n")
            pipe.write((ROOT / "scripts/schema.sql").read_bytes())
            if create_reader:
                pipe.write(b"""
CREATE ROLE reader NOLOGIN;
GRANT USAGE ON SCHEMA catalog TO reader;
GRANT SELECT ON catalog.markets, catalog.products, catalog.prices TO reader;
ALTER ROLE reader SET statement_timeout = '10s';
""")
            for table in ("products", "markets", "prices"):
                pipe.write(f"\nCOPY catalog.{table} FROM STDIN WITH CSV HEADER;\n".encode())
                if not full:
                    source = io.BytesIO(tables[table])
                elif table == "prices":
                    source = gzip.open(data / "prices.csv.gz", "rb")
                else:
                    source = (data / f"{table}.csv").open("rb")
                with source:
                    shutil.copyfileobj(source, pipe)
                pipe.write(b"\\.\n")
            # Validate references in bulk instead of queuing two triggers per price.
            pipe.write(b"""
ALTER TABLE catalog.prices
    ADD FOREIGN KEY (market_id) REFERENCES catalog.markets,
    ADD FOREIGN KEY (product_id) REFERENCES catalog.products;
""")
            if full:
                pipe.write(f"""
DO $$ BEGIN
    IF (SELECT count(*) FROM catalog.products) <> {int(summary["presentations"])}
       OR (SELECT count(*) FROM catalog.markets) <> {int(summary["markets"])}
       OR (SELECT count(DISTINCT week_start) FROM catalog.prices) <> {int(summary["weeks"])} THEN
        RAISE EXCEPTION 'Catalog does not match summary.json';
    END IF;
END $$;
""".encode())
            pipe.write(f"""
DO $$ BEGIN
    IF (SELECT count(*) FROM catalog.prices) <> {rows} THEN
        RAISE EXCEPTION 'Unexpected price count';
    END IF;
END $$;
ANALYZE catalog.prices;
SELECT count(*) AS observations, count(DISTINCT week_start) AS weeks,
       count(*) FILTER (WHERE kg_co2e_per_kg IS NOT NULL) AS with_factor
FROM catalog.prices JOIN catalog.products ON products.id = product_id;
SELECT pg_size_pretty(sum(pg_total_relation_size(oid))::bigint) AS catalog_size
FROM pg_class WHERE relnamespace = 'catalog'::regnamespace AND relkind = 'r';
COMMIT;
""".encode())
            pipe.close()
        except BrokenPipeError:
            raise SystemExit("PostgreSQL rejected the import. Check the psql error above.") from None
        if process.wait():
            raise SystemExit("Catalog import failed")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--container", help="Local PostgreSQL Docker container name")
    parser.add_argument("--create-reader", action="store_true", help="Create a dedicated NOLOGIN reader role")
    parser.add_argument("--full", action="store_true", help="Use the locally prepared history instead of sample.json")
    args = parser.parse_args()
    load(args.container, args.full, args.create_reader)
