#!/usr/bin/env bash
# Checks /healthz and (if ICAL_CHECK_URL is set) one outbound feed. Exit 0 = healthy.
# Point an external monitor at these, or cron this and alert on non-zero exit:
#   */5 * * * * cd /srv/woodside && bash deploy/monitoring/uptime-check.sh || echo "woodside DOWN" | mail -s alert you@example.com
set -euo pipefail

cd "$(dirname "$0")/.."                      # -> deploy/
set -a; [ -f .env.prod ] && . ./.env.prod; set +a

BASE="${1:-${APP_URL:-http://localhost}}"
fail=0

code="$(curl -sS -m 10 -o /dev/null -w '%{http_code}' "$BASE/healthz" || echo 000)"
if [ "$code" = "200" ]; then echo "healthz: ok"; else echo "healthz: FAIL (HTTP $code)"; fail=1; fi

if [ -n "${ICAL_CHECK_URL:-}" ]; then
  if curl -fsS -m 15 "$ICAL_CHECK_URL" | grep -q "BEGIN:VCALENDAR"; then
    echo "ical: ok"
  else
    echo "ical: FAIL ($ICAL_CHECK_URL)"; fail=1
  fi
fi

exit "$fail"
