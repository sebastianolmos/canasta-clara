"""Export a small, dated selection for a static first visit."""
import csv
import gzip
import json
from pathlib import Path

DATA = Path(__file__).resolve().parents[1] / "data"
WEEK = "2026-12-07"


def read(name):
    with (DATA / name).open(encoding="utf8") as source:
        return {r["id"]: r for r in csv.DictReader(source)}


def sample():
    products = read("products.csv")
    markets = {k: m for k, m in read("markets.csv").items()
               if m["region_id"] == "13" and m["sector"] == "Centro"
               and m["channel"] in {"Supermercado", "Feria libre"}}
    selected = {}
    with gzip.open(DATA / "prices.csv.gz", "rt", encoding="utf8") as source:
        for line in source:
            if not line.startswith(WEEK):
                continue
            _, end, market, pid, low, high, price = line.strip().split(",")
            if market in markets:
                selected.setdefault(pid, {})[markets[market]["channel"]] = (
                    int(price), int(low), int(high), end)
    pairs = []
    for pid, quotes in selected.items():
        if len(quotes) == 2:
            pairs.append(dict(products[pid], prices={k: v[0] for k, v in quotes.items()},
                              ranges={k: v[1:3] for k, v in quotes.items()}))
    if not pairs:
        raise ValueError("No matching prices for the reference week")
    week_end, = {quote[3] for quotes in selected.values() for quote in quotes.values()}
    result = dict(source="ODEPA", week_start=WEEK, week_end=week_end, region_id=13,
                  sector="Centro", markets=list(markets.values()), items=pairs)
    (DATA / "sample.json").write_text(json.dumps(result, ensure_ascii=False, indent=2)+"\n", encoding="utf8")
    print(len(pairs), "comparable presentations")


if __name__ == "__main__":
    sample()
