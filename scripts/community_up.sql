CREATE SCHEMA community;

CREATE TABLE community.price_reports (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    barcode text NOT NULL CHECK (barcode ~ '^([0-9]{8}|[0-9]{12,14})$'),
    presentation text NOT NULL CHECK (char_length(btrim(presentation)) BETWEEN 1 AND 80),
    format_key text NOT NULL CHECK (char_length(btrim(format_key)) BETWEEN 1 AND 80),
    price_clp integer NOT NULL CHECK (price_clp BETWEEN 50 AND 500000),
    region_id smallint NOT NULL CHECK (region_id BETWEEN 1 AND 16),
    commune text NOT NULL CHECK (char_length(btrim(commune)) BETWEEN 2 AND 80),
    commune_key text NOT NULL CHECK (char_length(btrim(commune_key)) BETWEEN 2 AND 80),
    store_name text CHECK (store_name IS NULL OR char_length(btrim(store_name)) BETWEEN 2 AND 120),
    store_key text CHECK (
        (store_name IS NULL) = (store_key IS NULL)
        AND (store_key IS NULL OR char_length(btrim(store_key)) BETWEEN 2 AND 120)
    ),
    observed_on date NOT NULL CHECK (
        observed_on >= DATE '2024-01-01'
        AND observed_on <= (created_at AT TIME ZONE 'UTC')::date + 1
    ),
    created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
    status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'rejected')),
    reporter_hash char(64) NOT NULL CHECK (reporter_hash ~ '^[0-9a-f]{64}$')
);

CREATE UNIQUE INDEX price_reports_dedup_idx
    ON community.price_reports (
        reporter_hash,
        barcode,
        format_key,
        region_id,
        commune_key,
        COALESCE(store_key, ''),
        observed_on
    );

CREATE INDEX price_reports_lookup_idx
    ON community.price_reports (barcode, region_id, status, observed_on DESC);
