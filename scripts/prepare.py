"""Build the reference snapshot from annual ODEPA files and OWID factors."""
import argparse
import csv
import gzip
import hashlib
import json
from collections import Counter
from decimal import Decimal, InvalidOperation, ROUND_HALF_UP
from pathlib import Path

DATA = Path(__file__).resolve().parents[1] / "data"
YEARS = (2024, 2025, 2026)
# Unit of the quoted price and minimum pack size. A 25 kg sack quotes CLP/kg.
UNITS = {
    "$/kilo": ("g", 1000, 0),
    "$/unidad": ("unit", 1, 1),
    "$/litro": ("ml", 1000, 0),
    "$/Caja de 1 Litro": ("ml", 1000, 1000),
    "$/botella 900 ml": ("ml", 900, 900),
    "$/envase 1 kilo": ("g", 1000, 1000),
    "$/bolsa 1 kilo": ("g", 1000, 1000),
    "$/kilo (en envase de 1 kilo)": ("g", 1000, 1000),
    "$/bolsa 800 grs": ("g", 800, 800),
    "$/pote 500 gramos": ("g", 500, 500),
    "$/pan de 250 gramos": ("g", 250, 250),
    "$/envase 400 gramos": ("g", 400, 400),
    **{f"$/kilo (en saco de {n} kilos)": ("g", 1000, n * 1000) for n in (5, 25)},
    **{f"$/{kind} {n} unidades": ("unit", n, n)
       for kind, sizes in (("bandeja", [12, 20, 30]), ("caja", [100, 180])) for n in sizes},
}

# Explicit category approximations. Never infer mass from litres or units.
GROUPS = {
    "Apples": ["Manzana"], "Bananas": ["Plátano"], "Potatoes": ["Papa"],
    "Tomatoes": ["Tomate"], "Citrus Fruit": ["Limón", "Mandarina", "Naranja"],
    "Root Vegetables": ["Zanahoria"], "Onions & Leeks": ["Cebolla"],
    "Berries & Grapes": ["Arándano (blue)", "Frambuesa", "Frutilla", "Uva"],
    "Brassicas": ["Brócoli", "Repollo", "Coliflor"],
    "Other Fruit": ["Cereza", "Chirimoya", "Damasco", "Durazno", "Kiwi", "Mango",
                    "Melón", "Pera", "Sandia", "Tuna"],
    "Other Vegetables": ["Ajo", "Apio", "Espinaca", "Espárragos", "Pepino ensalada",
                         "Pimiento", "Zapallo", "Zapallo italiano", "Lechuga", "Alcachofa"],
    "Other Pulses": ["Lentejas 6 mm", "Garbanzos sin piel", "Poroto Blanco (Inia)",
                     "Poroto Hallado", "Poroto Negro", "Poroto Tórtola"],
    "Rice": ["Arroz grano ancho grado 1", "Arroz grano ancho grado 2",
             "Arroz grano largo delgado grado 2"],
    "Cheese": ["Queso Chanco", "Queso Gauda", "Queso Mantecoso"],
    "Lamb & Mutton": ["Cordero"],
    "Pig Meat": ["Cerdo Costillar", "Cerdo Lomo", "Cerdo Pulpa c/hueso",
                 "Cerdo Pulpa s/hueso", "Chuleta (Parrillera)", "Chuleta (centro)"],
    "Poultry Meat": ["Pollo Entero", "Pollo Pechuga", "Pollo Pechuga Deshuesada",
                     "Pollo Trutro Entero", "Pavo Osobuco", "Pavo Pechuga s/hueso",
                     "Pavo Trutro Ala", "Pavo Trutro Corto"],
}
FACTOR = {item: key for key, items in GROUPS.items() for item in items}


def download(raw):
    import requests
    raw.mkdir(parents=True, exist_ok=True)

    def fetch(url):
        response = requests.get(url, timeout=90)
        response.raise_for_status()
        return response

    base = "https://datos.odepa.gob.cl/"
    resources = fetch(base + "api/3/action/package_show?id=precios-consumidor").json()["result"]["resources"]
    for year in YEARS:
        url = next(r["url"] for r in resources if str(year) in r["name"] and r["format"].lower() == "csv")
        if not url.startswith(base):
            raise ValueError(url)
        (raw / f"odepa-{year}.csv").write_bytes(fetch(url).content)
    response = fetch("https://ourworldindata.org/grapher/ghg-per-kg-poore.csv")
    rows = list(csv.DictReader(response.content.decode("utf-8-sig").splitlines()))
    (raw / "factores.json").write_text(json.dumps(rows, ensure_ascii=False, indent=2), encoding="utf8")


def write_csv(name, header, rows):
    with (DATA / name).open("w", encoding="utf8", newline="") as out:
        writer = csv.writer(out, lineterminator="\n")
        writer.writerow(header.split())
        writer.writerows(rows)


def prepare(raw):
    DATA.mkdir(exist_ok=True)
    factors = {r["Entity"]: r["Greenhouse gas emissions per kilogram"]
               for r in json.loads((raw / "factores.json").read_text(encoding="utf8"))}
    products, markets = {}, {}
    weeks, regions, names = set(), set(), set()
    totals = Counter()
    rejected, checksums = [], {}
    with gzip.GzipFile(DATA / "prices.csv.gz", "wb", compresslevel=5, mtime=0) as out:
        out.write(b"week_start,week_end,market_id,product_id,low,high,mean_clp\n")
        for year in YEARS:
            source = raw / f"odepa-{year}.csv"
            checksums[source.name] = hashlib.sha256(source.read_bytes()).hexdigest()
            with source.open(encoding="utf-8-sig", newline="") as f:
                records = csv.reader(f)
                header = next(records)
                if header[3:] != ["Fecha inicio", "Fecha termino", "ID region", "Region", "Sector",
                                  "Tipo de punto monitoreo", "Grupo", "Producto", "Unidad",
                                  "Precio minimo", "Precio maximo", "Precio promedio"]:
                    raise ValueError(header)
                for line, row in enumerate(records, 2):
                    _, _, _, start, end, region, label, sector, channel, group, product, unit, lo, hi, avg = row
                    try:
                        mean = Decimal(avg.replace(",", "."))
                        valid = 0 < int(lo) <= mean <= int(hi)
                    except (ValueError, InvalidOperation):
                        valid = False
                    if not valid:
                        rejected.append([year, line, product, lo, hi, avg])
                        continue
                    product = " ".join(product.split()).replace("Lentejas 6mm", "Lentejas 6 mm")
                    food = product.split("|")[0]
                    key = group, product, unit
                    pid = products.setdefault(key, len(products) + 1)
                    market = int(region), label, sector, channel
                    mid = markets.setdefault(market, len(markets) + 1)
                    names.add(food)
                    weeks.add(start)
                    regions.add(label)
                    price = int(mean.to_integral_value(rounding=ROUND_HALF_UP))
                    totals[year] += 1
                    out.write(f"{start},{end},{mid},{pid},{lo},{hi},{price}\n".encode())
    catalog = []
    for (group, product, unit), pid in products.items():
        measure, amount, pack = UNITS[unit]
        food = product.split("|")[0]
        factor = FACTOR.get(food) if measure == "g" else None
        catalog.append((pid, group, product, food, unit, measure, amount, pack,
                        factor, factors[factor] if factor else None))
    write_csv("products.csv", "id category description food unit measure amount pack factor kg_co2e_per_kg", catalog)
    write_csv("markets.csv", "id region_id region sector channel", [(v, *k) for k, v in markets.items()])
    summary = dict(rows=sum(totals.values()), years=totals, weeks=len(weeks), first=min(weeks),
                   last=max(weeks), regions=sorted(regions), markets=len(markets), foods=len(names),
                   presentations=len(products), with_factor=sum(bool(x[-1]) for x in catalog),
                   rejected=rejected, sha256=checksums)
    (DATA / "summary.json").write_text(json.dumps(summary, ensure_ascii=False, indent=2)+"\n", encoding="utf8")
    print(summary)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--raw", type=Path, default=DATA / "raw")
    parser.add_argument("--download", action="store_true")
    args = parser.parse_args()
    if args.download:
        download(args.raw)
    prepare(args.raw)
