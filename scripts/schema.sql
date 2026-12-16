CREATE SCHEMA IF NOT EXISTS catalog;
CREATE TABLE catalog.markets (
    id smallint PRIMARY KEY,
    region_id smallint NOT NULL,
    region text NOT NULL,
    sector text NOT NULL,
    channel text NOT NULL,
    UNIQUE (region_id, sector, channel)
);
CREATE TABLE catalog.products (
    id smallint PRIMARY KEY,
    category text NOT NULL,
    description text NOT NULL,
    food text NOT NULL,
    unit text NOT NULL,
    measure text NOT NULL CHECK (measure IN ('g','ml','unit')),
    amount integer NOT NULL CHECK (amount > 0),
    pack integer NOT NULL CHECK (pack >= 0),
    factor text,
    kg_co2e_per_kg numeric CHECK (kg_co2e_per_kg > 0),
    CHECK ((factor IS NULL) = (kg_co2e_per_kg IS NULL)),
    CHECK (factor IS NULL OR measure = 'g'),
    UNIQUE (category, description, unit)
);
CREATE TABLE catalog.prices (
    week_start date NOT NULL,
    week_end date NOT NULL CHECK (week_end >= week_start),
    market_id smallint NOT NULL REFERENCES catalog.markets,
    product_id smallint NOT NULL REFERENCES catalog.products,
    low integer NOT NULL CHECK (low > 0),
    high integer NOT NULL,
    mean_clp integer NOT NULL CHECK (mean_clp BETWEEN low AND high),
    PRIMARY KEY (market_id, week_start, product_id)
);
