"""Apply, revert, or purge the independent community price reports schema."""
import argparse
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
ROLE = "community_app"


def run_psql(sql: bytes, container: str | None = None) -> None:
    command = ["psql", "-X", "-v", "ON_ERROR_STOP=1"]
    if container:
        command = ["docker", "exec", "-i", container, *command, "-U", "postgres", "-d", "postgres"]
    with subprocess.Popen(command, stdin=subprocess.PIPE) as process:
        assert process.stdin is not None
        try:
            process.stdin.write(sql)
            process.stdin.close()
        except BrokenPipeError:
            raise SystemExit("PostgreSQL rejected the community migration.") from None
        if process.wait():
            raise SystemExit("Community migration failed.")


def migrate_up(container: str | None = None, create_role: bool = False) -> None:
    parts = [b"BEGIN;\nSET client_encoding='UTF8';\n"]
    parts.append((ROOT / "scripts/community_up.sql").read_bytes())
    if create_role:
        parts.append(f"""
DO $$ BEGIN
    IF to_regrole('{ROLE}') IS NULL THEN
        CREATE ROLE {ROLE} NOLOGIN;
    END IF;
END $$;
ALTER ROLE {ROLE} SET statement_timeout = '5s';
REVOKE ALL ON SCHEMA community FROM PUBLIC;
GRANT USAGE ON SCHEMA community TO {ROLE};
GRANT SELECT, INSERT ON community.price_reports TO {ROLE};
GRANT USAGE ON SEQUENCE community.price_reports_id_seq TO {ROLE};
""".encode())
    else:
        parts.append(f"""
REVOKE ALL ON SCHEMA community FROM PUBLIC;
DO $$ BEGIN
    IF to_regrole('{ROLE}') IS NOT NULL THEN
        GRANT USAGE ON SCHEMA community TO {ROLE};
        GRANT SELECT, INSERT ON community.price_reports TO {ROLE};
        GRANT USAGE ON SEQUENCE community.price_reports_id_seq TO {ROLE};
    END IF;
END $$;
""".encode())
    parts.append(b"COMMIT;\n")
    run_psql(b"".join(parts), container)


def migrate_down(container: str | None = None, drop_role: bool = False) -> None:
    parts = [b"BEGIN;\nSET client_encoding='UTF8';\n"]
    parts.append((ROOT / "scripts/community_down.sql").read_bytes())
    if drop_role:
        parts.append(f"DROP ROLE IF EXISTS {ROLE};\n".encode())
    parts.append(b"COMMIT;\n")
    run_psql(b"".join(parts), container)


def purge_expired(container: str | None = None, retention_days: int = 90) -> None:
    if retention_days < 31:
        raise SystemExit("Retention must exceed the 30-day active window.")
    sql = f"""
BEGIN;
DELETE FROM community.price_reports
WHERE observed_on < CURRENT_DATE - {int(retention_days)};
COMMIT;
""".encode()
    run_psql(sql, container)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=("up", "down", "purge"), help="Migration action")
    parser.add_argument("--container", help="Local PostgreSQL Docker container name")
    parser.add_argument("--create-role", action="store_true", help=f"Ensure NOLOGIN role {ROLE} with minimal permissions")
    parser.add_argument("--drop-role", action="store_true", help=f"Drop role {ROLE} when reverting")
    parser.add_argument("--retention-days", type=int, default=90, help="Retention window in days for purge (min 31)")
    args = parser.parse_args()
    if args.action == "up":
        migrate_up(args.container, args.create_role)
    elif args.action == "down":
        migrate_down(args.container, args.drop_role)
    else:
        purge_expired(args.container, args.retention_days)
