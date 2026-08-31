#!/usr/bin/env bash
# Non-destructive: restores a dump into a throwaway database, runs a sanity query,
# then drops it. Proves the backup is restorable without touching production.
#   bash deploy/backup/restore-check.sh [path/to/dump]     (default: newest)
# Weekly cron is recommended.
set -euo pipefail

cd "$(dirname "$0")/.."                      # -> deploy/
set -a; [ -f .env.prod ] && . ./.env.prod; set +a
: "${POSTGRES_USER:?set in .env.prod}"

BACKUP_DIR="${BACKUP_DIR:-./backups}"
dump="${1:-$(ls -1t "$BACKUP_DIR"/woodside-*.dump 2>/dev/null | head -1 || true)}"
[ -n "$dump" ] && [ -f "$dump" ] || { echo "no dump found (looked in $BACKUP_DIR)" >&2; exit 1; }
echo "restore-check: $dump"

scratch="woodside_restore_check"
dc() { docker compose -f compose.prod.yml exec -T postgres "$@"; }
q() { dc psql -U "$POSTGRES_USER" -d "$scratch" -tAc "$1" | tr -d '[:space:]'; }

cleanup() { dc psql -U "$POSTGRES_USER" -d postgres -c "DROP DATABASE IF EXISTS $scratch;" >/dev/null 2>&1 || true; }
trap cleanup EXIT

cleanup
dc psql -U "$POSTGRES_USER" -d postgres -c "CREATE DATABASE $scratch;" >/dev/null
dc pg_restore -U "$POSTGRES_USER" -d "$scratch" --no-owner --no-privileges < "$dump" >/dev/null 2>&1 || true

rooms="$(q 'SELECT count(*) FROM "Room";')"
users="$(q 'SELECT count(*) FROM "AppUser";')"
listings="$(q 'SELECT count(*) FROM "ListingMapping";')"
migrations="$(q 'SELECT count(*) FROM "_prisma_migrations";')"

echo "restored -> rooms=$rooms users=$users listings=$listings migrations=$migrations"
if [ "${rooms:-0}" -ge 1 ] && [ "${users:-0}" -ge 1 ] && [ "${migrations:-0}" -ge 1 ]; then
  echo "PASS"
else
  echo "FAIL: sanity checks did not pass" >&2
  exit 1
fi
