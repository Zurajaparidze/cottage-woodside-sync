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
| **5** | **Outbound feeds** | **✅ done — per-listing `.ics`, `/ical/:platform/:token.ics`, echo suppression** |
| 6 | Dashboard | ⬜ next |
| 7 | Testing | ⬜ |
| 8 | Deployment | ⬜ |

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

### Running the integration tests

```bash
docker compose up -d postgres
docker compose exec -T postgres createdb -U woodside woodside_test || true
DATABASE_URL="postgresql://woodside:woodside@localhost:5432/woodside_test?schema=public" npx prisma migrate deploy
TEST_DATABASE_URL="postgresql://woodside:woodside@localhost:5432/woodside_test?schema=public" npm run test:integration
```

Without `TEST_DATABASE_URL`, `npm test` runs the unit suite and skips the
integration file.

### Full stack in Docker

```bash
docker compose up --build    # postgres + web (migrates on boot) + worker
```

## Layout

```
src/
  app/        Next.js App Router — dashboard (Phase 6) + API routes + /ical feeds (Phase 5)
  domain/     framework-free core: fetch, parse, resolve, canonical, conflict, outbound
  worker/     standalone sync loop (own process; advisory-locked in Phase 3)
  lib/        env validation, Prisma client, AES-256-GCM url sealing
prisma/       schema + seed
scripts/      hash-password, gen-secrets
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
