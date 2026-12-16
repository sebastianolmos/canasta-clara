FROM postgres:17-alpine
RUN apk add --no-cache python3
COPY scripts/load.py scripts/schema.sql scripts/migrate_community.py scripts/community_up.sql scripts/community_down.sql /opt/catalog/scripts/
COPY --chmod=755 database/init.sh /docker-entrypoint-initdb.d/10-catalog.sh
