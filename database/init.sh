#!/bin/sh
set -eu

case "$CATALOG_MODE" in
  sample) python3 /opt/catalog/scripts/load.py ;;
  full) python3 /opt/catalog/scripts/load.py --full ;;
  *) echo "CATALOG_MODE must be sample or full" >&2; exit 1 ;;
esac

psql -X -v ON_ERROR_STOP=1 <<'SQL'
CREATE ROLE reader LOGIN PASSWORD 'local_reader';
GRANT USAGE ON SCHEMA catalog TO reader;
GRANT SELECT ON ALL TABLES IN SCHEMA catalog TO reader;
SQL
