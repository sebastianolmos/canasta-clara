#!/bin/sh
set -eu

case "$CATALOG_MODE" in
  sample) python3 /opt/catalog/scripts/load.py --create-reader ;;
  full) python3 /opt/catalog/scripts/load.py --create-reader --full ;;
  *) echo "CATALOG_MODE must be sample or full" >&2; exit 1 ;;
esac

psql -X -v ON_ERROR_STOP=1 <<'SQL'
ALTER ROLE reader LOGIN PASSWORD 'local_reader';
SQL
