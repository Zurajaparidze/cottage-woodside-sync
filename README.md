# Cottage Woodside — Calendar Sync Engine

Room-level availability sync between **Airbnb** (7 listings: 5 rooms + Entire Lodge + 2BR Suite)
and **Booking.com** (5 room-type listings) for one 5-room property in Mestia, Georgia.

Official iCal export/import only — no scraping, no private APIs. It cannot make either
platform refresh faster than its own cycle (~3 h Airbnb, ~2–4 h Booking.com); it makes
everything *else* in the loop instant and keeps the 12 feeds mutually consistent at the
level of the physical room. Full rationale: **Phase 1 architecture brief** (`docs/`).

## Status

| Phase | | |
|---|---|---|
| 1 | Research & architecture | ✅ done |
| 2 | Project setup | ✅ done |
| 3 | iCal ingestion | ✅ done — fetch, parse, resolve, reconcile, worker, cron |
| 4 | Canonical availability | ✅ done — fold, buffers, priority, conflicts, pool self-heal |
| 5 | Outbound feeds | ✅ done — per-listing `.ics`, `/ical/:platform/:token.ics`, echo suppression |
| 6 | Dashboard | ✅ done — auth, overview, calendar, conflicts, logs, settings, manual controls |
| 7 | Testing | ✅ done — 117 unit + integration tests, e2e smoke, `src/domain` coverage gate |
| **8** | **Deployment** | **✅ done — prod Compose (web + worker + postgres + Caddy), backups, runbook** |

## Dashboard (Phase 6)

Sign in at `/login` with the seeded admin (`ADMIN_EMAIL` / your `hash-password`
output). Everything under `/` and every `/api/*` route except `/ical/*`,
`/api/cron/*`, `/api/health` and the login endpoint requires an `iron-session`
cookie; passwords are argon2id.

- **Overview** — per-room and per-listing status, roll-up sync health, last-sync
  summary, next scheduled fetch, and an honest "estimated propagation window"
  (the platform import cycle, not a promise). "Sync all now" and per-feed "Sync
  now" buttons.
- **Calendar** — month grid filtered by room, events coloured by source, a
  "blocks rooms 1–5" note for combined bookings, and an event drawer (source,
  dates, UID, status, timestamps) with the **reassign-rooms** control for a 2BR
  Suite booking.
- **Conflicts** — open overlaps with both reservations shown; acknowledge /
  resolve (resolving re-runs canonical so `conflictWidensBlocks` releases).
- **Sync log** — runs + filterable, paginated events.
- **Settings** — rooms and listings CRUD with room-mapping, masked import URLs
  (replace-only, never shown in full), outbound feed URL with copy + token
  rotate, a **raw source-feed viewer** (server-fetched; URL never exposed), and
  the full `PropertyConfig` form.

## Prerequisites

- **Node 20.11+** (`node -v`) — not currently installed on this machine; install via
  [nvm](https://github.com/nvm-sh/nvm) (`nvm install 20`) or [nodejs.org](https://nodejs.org).
- **Docker + Docker Compose** (for local Postgres, and later the full stack).

## Local development

```bash
# 1. secrets + env
cp .env.example .env
npm install
npm run gen-secrets          # paste the 3 lines into .env
npm run hash-password -- 'your admin password'   # paste into ADMIN_PASSWORD_HASH, set ADMIN_EMAIL

# 2. database (Postgres only, via compose)
docker compose up -d postgres

# 3. schema + seed
npm run db:migrate           # first run: creates the initial migration
npm run db:seed              # 1 property, 5 rooms, 12 listing mappings (placeholder URLs)

# 4. run
npm run dev                  # web on http://localhost:3000
npm run worker:watch         # sync worker (skeleton in Phase 2)
```

Health check: `curl localhost:3000/api/health` → `{"status":"ok","db":"up"}`.

### The sync engine (Phase 3)

The worker wakes every `WORKER_TICK_SECONDS` and runs one pass over every feed
whose `FeedState.nextFetchAt` is due: SSRF-guarded conditional fetch → `node-ical`
parse → resolve each event to physical room(s) (fixed fan-out, or least-contended
pool allocation for the 2BR Suite) → diff vs stored rows (NEW / MODIFIED /
CANCELLED, with a truncated-feed guard) → write `Reservation` /
`PooledAllocation` / `FeedFingerprint` rows and `SyncEvent` log lines.

It then **finalises** every room touched in the pass: settle provisional pool
allocations onto the least-contended rooms, detect guest-vs-guest overlaps (→
`Conflict` rows, both reservations kept), recompute `AvailabilityBlock` — one row
per blocked room-day, `reason` by priority (confirmed reservation > manual >
imported block > unknown), confirmed bookings widened by the configured buffer
days — and **regenerate the outbound `.ics`** for every listing covering a
changed room. `GET /api/rooms/:id/availability?from=&to=` returns coalesced
blocked ranges.

### Outbound feeds (Phase 5)

Each listing's feed is the union of its mapped rooms' blocked days (a POOL listing
= its own bookings), coalesced into `VEVENT`s with a generic `SUMMARY:Not
available` (no room / listing / platform / reservation identifiers) and a fixed
`DTSTAMP` so the bytes are stable for unchanged availability. Served at

```
GET /ical/airbnb/<outboundToken>.ics
GET /ical/booking/<outboundToken>.ics
```

with `Content-Type: text/calendar`, `Cache-Control: no-cache, must-revalidate`,
`ETag` + `If-None-Match` → `304`, a per-token rate limit, and `404` for an
unknown token or platform mismatch. When we emit a block, every listing that
covers those rooms is recorded in `FeedFingerprint.emittedToListingIds`; on
re-ingest, an event with our UID namespace or a block-shaped event whose dates
match a range we emitted for that listing is dropped before it can become a
reservation (and its dates are protected from being read as a cancellation).

Trigger a pass by hand:

```bash
curl -X POST localhost:3000/api/cron/sync \
  -H "Authorization: Bearer $CRON_SECRET"
# optional: {"listingIds":["<id>", ...]} to sync specific feeds
```

### Tests

```bash
# unit only — no infra
npm test

# unit + integration (needs a migrated throwaway DB)
docker compose up -d postgres
docker compose exec -T postgres createdb -U woodside woodside_test || true
export TDB="postgresql://woodside:woodside@localhost:5432/woodside_test?schema=public"
DATABASE_URL="$TDB" npx prisma migrate deploy
TEST_DATABASE_URL="$TDB" npm test              # 117 tests
TEST_DATABASE_URL="$TDB" npm run test:coverage # + the src/domain coverage gate (92% lines / 75% branches)

# end-to-end smoke (login → add listing → calendar → manual sync)
npx playwright install chromium   # one-time
TEST_DATABASE_URL="$TDB" npm run test:e2e
```

Without `TEST_DATABASE_URL`, integration files skip themselves and the unit suite
still passes. The e2e run resets + seeds `woodside_test` and boots `next dev` on
port 3210 itself.

**Covered** (brief §23): both platforms' iCal incl. CRLF / folding / escaped
text / TZID datetimes / BOM / bare-date DTSTART; NEW / MODIFIED (date shift &
status) / CANCELLED (by `STATUS` and by disappearance); duplicate UID; the same
stay via a combined *and* an individual listing → one canonical block, no
conflict; timezone, all-day and `DTEND` edges; unreachable + malformed feeds →
notification + exponential backoff + clean recovery, with the URL redacted from
the stored error; generated `.ics` RFC 5545 validity + round-trip; sync-loop
prevention across combined listings and the Booking.com ambiguous case, with a
genuine independent booking still raising a conflict.

### Full stack in Docker (local)

```bash
docker compose up --build    # postgres + web (migrates on boot) + worker
```

## Production

The production stack lives in **[`deploy/`](./deploy/)** — a Compose file with
postgres (private), a one-shot `prisma migrate deploy`, `web`, the `worker`, and
Caddy for automatic TLS; plus `pg_dump` backup + non-destructive restore-check
scripts and a `/healthz` uptime check.

- **[deploy/DEPLOY.md](./deploy/DEPLOY.md)** — self-hosted (Docker Compose): first
  deploy, secret generation, upgrades, worker-vs-cron, backups, monitoring.
- **[deploy/FLY.md](./deploy/FLY.md)** — deploying to Fly.io (`fly.toml` at the
  repo root; two process groups, `release_command` migrations, Fly Postgres).
- **[deploy/RUNBOOK.md](./deploy/RUNBOOK.md)** — rotate a feed token, replace a
  source URL, respond to a conflict, force a resync, restore from backup.

```bash
cd deploy && cp .env.prod.example .env.prod && $EDITOR .env.prod
docker compose -f compose.prod.yml --env-file .env.prod up -d --build
```

## Layout

```
src/
  app/        Next.js App Router — dashboard + API routes + /ical feeds + /healthz
  domain/     framework-free core: fetch, parse, resolve, canonical, conflict, outbound, overview
  worker/     standalone sync loop (own process; SyncLock-guarded)
  lib/        env validation, Prisma client, AES-256-GCM url sealing, session, rate limit
prisma/       schema + migrations + seed
scripts/      hash-password, gen-secrets
deploy/       production Compose, Caddyfile, backup + monitoring scripts, DEPLOY.md, RUNBOOK.md
tests/        unit · integration (Postgres) · e2e (Playwright)
```

## Key commands

| | |
|---|---|
| `npm run dev` | Next dev server |
| `npm run worker:watch` | sync worker with reload |
| `npm run db:migrate` | create/apply a dev migration |
| `npm run db:seed` | (re)seed the fixed topology — idempotent |
| `npm run db:studio` | Prisma Studio |
| `npm run typecheck` / `lint` / `test` | CI gates |

## Notes

- The 12 real iCal URLs are **not** in env — they live encrypted in the DB, entered via
  the Settings UI (Phase 6). The seed inserts placeholders.
- The **2-Bedroom Family Suite** is a flexible pool of Rooms 1–4 (2 per booking),
  allocated per-reservation (least-contended, provisional until you confirm near check-in).
  See the Phase 1 brief §15.
- `npm ci` / the Docker build need `package-lock.json` — run `npm install` once and commit it.
