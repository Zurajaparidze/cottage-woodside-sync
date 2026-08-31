#!/usr/bin/env bash
# Nightly Postgres backup. Writes a compressed pg_dump to $BACKUP_DIR and prunes
# to the newest $BACKUP_KEEP. Run from anywhere:
#   bash deploy/backup/backup.sh
# Cron (as the deploy user):
#   17 3 * * *  cd /srv/woodside && bash deploy/backup/backup.sh >> deploy/backups/backup.log 2>&1
set -euo pipefail

cd "$(dirname "$0")/.."                      # -> deploy/
set -a; [ -f .env.prod ] && . ./.env.prod; set +a
: "${POSTGRES_USER:?set in .env.prod}" "${POSTGRES_DB:?set in .env.prod}"

BACKUP_DIR="${BACKUP_DIR:-./backups}"
KEEP="${BACKUP_KEEP:-14}"
mkdir -p "$BACKUP_DIR"

dc() { docker compose -f compose.prod.yml "$@"; }

ts="$(date -u +%Y%m%dT%H%M%SZ)"
out="$BACKUP_DIR/woodside-$ts.dump"

dc exec -T postgres pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc --no-owner --no-privileges > "$out"

size="$(wc -c < "$out" | tr -d '[:space:]')"
if [ "${size:-0}" -lt 2048 ]; then
  echo "$(date -u +%FT%TZ) FAIL backup too small (${size} bytes) — removing" >&2
  rm -f "$out"
  exit 1
fi
echo "$(date -u +%FT%TZ) OK  $out (${size} bytes)"

# prune old dumps
ls -1t "$BACKUP_DIR"/woodside-*.dump 2>/dev/null | tail -n "+$((KEEP + 1))" | xargs -r rm -f

# optional off-box copy
if [ -n "${BACKUP_REMOTE:-}" ] && command -v rclone >/dev/null 2>&1; then
  rclone copy "$out" "$BACKUP_REMOTE/" && echo "$(date -u +%FT%TZ) OK  copied to $BACKUP_REMOTE"
fi
