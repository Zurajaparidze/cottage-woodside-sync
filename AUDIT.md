# Cottage Woodside — Technical Audit

Read-only investigation performed before feature work. No code was changed in this pass.
Scope: the codebase as it exists on `main` (HEAD `af405b1`).

---

## Part 1 — Stack & facts

### 1. Frontend / backend stack and versions

One Next.js application; there is no separate backend service.

| Area | Choice | Version (package.json) |
|---|---|---|
| Framework | Next.js **App Router**, single project (web + API + `/ical` feeds) | `next ^15.1.6` (running 15.5.x) |
| UI runtime | React | `react ^19.0.0`, `react-dom ^19.0.0` |
| Language | TypeScript, `strict`, `noUncheckedIndexedAccess`, `noImplicitOverride`, `moduleResolution: bundler` | `typescript ^5.7.3`, target ES2022 |
| Node | engine `>=20.11`; Docker image `node:22-slim`; CI uses Node 20 | — |
| Styling | Tailwind CSS 3 + PostCSS + autoprefixer; CSS-variable-backed tokens | `tailwindcss ^3.4.17` |
| Icons | `lucide-react` | `^1.41.0` |
| Dates | Luxon (all date math), civil `YYYY-MM-DD` strings internally | `luxon ^3.5.0` |
| Validation | Zod on every route body / query | `zod ^3.24.1` |
| Auth session | `iron-session` (signed cookie) | `^8.0.4` |
| Password hash | `@node-rs/argon2` (argon2id) | `^2.0.2` |
| iCal parse | `node-ical` | `^0.20.1` |
| iCal generate | `ical-generator` | `^8.0.1` |
| Tests | Vitest (unit + integration), Playwright (e2e smoke) | `vitest ^2.1.8`, `@playwright/test ^1.62.1` |

No component library (no MUI / shadcn / Radix). UI primitives are hand-rolled in
`src/components/ds.tsx` (current design system) and a legacy `src/components/ui.tsx`.
`next.config.mjs` marks `node-ical`, `ical-generator`, `@node-rs/argon2` as
`serverExternalPackages`. No `middleware.ts`.

### 2. Database and ORM / query layer

- **PostgreSQL** (16 in `docker-compose.yml` / CI; Fly Postgres in production).
- **Prisma 6** (`@prisma/client ^6.3.1`, `prisma ^6.3.1`). Single `datasource db` on `DATABASE_URL`.
- Schema: `prisma/schema.prisma`. Generated client is default location (bundled in `node_modules`).
- Migrations: `prisma/migrations/` — **4 migrations** so far:
  `20260830125132_init`, `20260830131905_sync_lock`, `20260831040704_generated_feed`,
  `20260906080000_outbound_sync_flag`. `migration_lock.toml` provider = `postgresql`.
  Applied in production by `npx prisma migrate deploy` in `fly.toml`
  `[deploy].release_command` (runs once per deploy in a temporary machine).
- Client singleton: `src/lib/prisma.ts` (global cache in non-production).
- All queries go through Prisma. Raw SQL is used only for `SELECT 1` health checks and
  the e2e `TRUNCATE`.

### 3. Authentication (single admin)

- **`AppUser`** table: `email` (unique), `passwordHash` (argon2id), `displayName?`, `isActive`.
  There is no role model — every authenticated user is a full admin.
- **Login**: `POST /api/auth/login` (`src/app/api/auth/login/route.ts`).
  In-process fixed-window rate limit (10 attempts / 5 min / IP via `x-forwarded-for`).
  `@node-rs/argon2` `verify`. On success, writes an `iron-session` cookie.
- **Session cookie**: `src/lib/session.ts` — name `woodside_session`, `httpOnly`,
  `sameSite: "lax"`, `secure` in production, `path: "/"`, `maxAge` 30 days, signed with
  `AUTH_SECRET`. Payload is `{ userId, email }`.
- **Guards** (no middleware — each surface guards itself):
  - `requirePageSession()` — server components / layouts; `redirect("/login")` when signed out.
    Used by `src/app/(dash)/layout.tsx`, which wraps every dashboard page.
  - `requireApiUser()` — route handlers; returns a `401 NextResponse` when signed out.
    Called at the top of essentially every `/api/*` handler.
- **Unauthenticated by design**: `/login`, `POST /api/auth/login`, `GET /ical/:platform/:token.ics`
  (capability-URL — the token is the credential), `POST /api/cron/sync` (bearer `CRON_SECRET`,
  `timingSafeEqual`), `GET /api/health`, `GET /healthz`.
- **Logout**: `POST /api/auth/logout` → `session.destroy()`.
- **Admin bootstrap**: `npm run db:seed` upserts `AppUser` from `ADMIN_EMAIL` +
  `ADMIN_PASSWORD_HASH` env (skipped if unset or still the placeholder). `npm run hash-password -- '<pw>'`
  produces the hash. No self-service signup, no password reset, no MFA.

### 4. Routes, API endpoints, UI components — mapped to sidebar sections

Sidebar (`src/components/AppShell.tsx` `NAV`): **Overview `/`**, **Calendar `/calendar`**,
**Inventory `/inventory`**, **Conflicts `/conflicts`**, **Sync Log `/logs`**, **Settings `/settings`**.
Desktop: fixed 248 px charcoal sidebar (`lg:`). Mobile: bottom nav. The header bell links to `/logs`
(there is no dedicated notifications page).

| Sidebar section | Page (route) | View component | Read model / domain | API endpoints it calls |
|---|---|---|---|---|
| **Overview** | `src/app/(dash)/page.tsx` | `OverviewView.tsx` | `src/domain/commandCenter.ts` `buildCommandCenter()` (server-rendered, no fetch on load) | `POST /api/sync` (header "Sync all"), `PATCH /api/conflicts/:id` (resolve), `POST /api/listings/:id/sync` (retry feed) |
| **Calendar** | `src/app/(dash)/calendar/page.tsx` | `CalendarView.tsx` | — | `GET /api/calendar?from&to[&roomId]`, `GET /api/inventory?from&to`, `POST /api/pooled-allocations/:id/assign` |
| **Inventory** | `src/app/(dash)/inventory/page.tsx` | `InventoryView.tsx` | `src/domain/inventory.ts` `buildInventory()` | `GET /api/inventory?from&to` |
| **Conflicts** | `src/app/(dash)/conflicts/page.tsx` | `ConflictsView.tsx` | — | `GET /api/conflicts?status=open|all`, `PATCH /api/conflicts/:id` (`{status, note?}`) |
| **Sync Log** | `src/app/(dash)/logs/page.tsx` | `LogsView.tsx` | — | `GET /api/logs?runId&listingId&level&type&limit&before` |
| **Settings** | `src/app/(dash)/settings/page.tsx` | `SettingsView.tsx` (tabs: Property / Rooms / Channels / Sync) | — | `GET/PATCH /api/config`, `GET/POST /api/rooms`, `PATCH/DELETE /api/rooms/:id`, `GET/POST /api/listings`, `PATCH/DELETE /api/listings/:id`, `GET /api/listings/:id/raw` |
| **Global shell** | `(dash)/layout.tsx` + `AppShell.tsx` | — | reads `PropertyConfig`, `Conflict` count, `Notification` unread count, `FeedState[]` | `POST /api/sync` (Sync all), `POST /api/auth/logout` |
| **Route-transition splash** | `src/app/(dash)/loading.tsx` | inline | — | — |
| **Login** | `src/app/login/page.tsx` | inline | — | `POST /api/auth/login` |

**All API routes** (every one is `export const dynamic = "force-dynamic"`):

| Route | Methods | Auth | Purpose |
|---|---|---|---|
| `/api/auth/login` | POST | public (rate-limited) | sign in |
| `/api/auth/logout` | POST | cookie | sign out |
| `/api/config` | GET, PATCH | cookie | `PropertyConfig` singleton (incl. `outboundSyncEnabled`) |
| `/api/rooms` | GET, POST | cookie | list / create rooms |
| `/api/rooms/:id` | PATCH, DELETE | cookie | edit / delete a room (delete blocked if mapped or has active reservations) |
| `/api/rooms/:id/block` | POST | cookie | create a **manual block** (`Reservation` source=MANUAL) → `finalizeCanonical` |
| `/api/rooms/:id/unblock` | POST | cookie | cancel a manual block → `finalizeCanonical` |
| `/api/rooms/:id/availability` | GET | cookie | coalesced blocked ranges for one room |
| `/api/listings` | GET, POST | cookie | list / create listing mappings (SSRF-checks + seals the import URL) |
| `/api/listings/:id` | PATCH, DELETE | cookie | edit mapping, replace import URL, rotate outbound token, toggle active |
| `/api/listings/:id/raw` | GET | cookie | server-fetch the source feed for inspection (URL never returned) |
| `/api/listings/:id/sync` | POST | cookie | run a sync pass for one feed (`trigger: MANUAL_FEED`) |
| `/api/pooled-allocations/:id/assign` | POST | cookie | manual room override for a 2BR-Suite booking → `finalizeCanonical` |
| `/api/calendar` | GET | cookie | reservations + `AvailabilityBlock` rows for a window |
| `/api/inventory` | GET | cookie | `buildInventory` — per-day sellable-room count |
| `/api/conflicts` | GET | cookie | conflict list (`?status=open|all`) |
| `/api/conflicts/:id` | PATCH | cookie | set conflict status; re-runs `finalizeCanonical` for the room |
| `/api/logs` | GET | cookie | last 40 `SyncRun` + paginated `SyncEvent` |
| `/api/notifications` | GET, POST | cookie | list / mark-all-read (see gap #4 — no UI list) |
| `/api/notifications/:id` | PATCH | cookie | mark one read |
| `/api/overview` | GET | cookie | **legacy** `buildOverview` read-model — not used by any page (see gap #3) |
| `/api/sync` | POST | cookie | manual "sync every active feed" (`trigger: MANUAL_ALL`) |
| `/api/cron/sync` | POST | bearer `CRON_SECRET` | scheduled pass over due feeds (`trigger: CRON`) |
| `/api/health` | GET | public | JSON `{status, db}` |
| `/ical/:platform/:token.ics` | GET | token | **outbound feed** (see §5) |
| `/healthz` | GET | public | plain-text `ok` / `degraded` liveness probe |

**Shared UI primitives** — `src/components/ds.tsx`: `Surface`, `SectionHeading`, `Brief`,
`StatusBadge`, `MetricCard`, `AlertCard`, `ConflictCard`, `ChannelBadge`, `SyncStatusIndicator`,
`OccupancyBar`, `RoomCard`, `RoadmapCard`, `cn`. Legacy `src/components/ui.tsx`: `Card`, `CardHead`,
`Pill`, `Dot`, `Button`, `Spinner`, `Field`, `inputCls`, `EmptyState`, `apiFetch`, `timeAgo`, `cn`
— of these only `apiFetch`, `timeAgo`, `cn` are still imported across views; `Button`/`Field`/
`inputCls`/`Card`/`Pill` are superseded and now unused (login was the last consumer).

### 5. iCal import / export / outbound sync, and the "paused" safeguard

**Import (inbound) pipeline** — `src/domain/ingest/` and `src/domain/ical/`:

1. `src/domain/ingest/runSyncPass.ts` — selects feeds (`isActive` + `FeedState.nextFetchAt` due,
   or an explicit `listingIds`), acquires the `SyncLock` row, runs feeds with concurrency 4,
   creates a `SyncRun`, then calls `finalizeCanonical` for every touched room, updates the run.
2. `src/domain/ingest/runFeedSync.ts` — one feed end to end:
   - decrypt the import URL (`src/lib/crypto.ts` `open`, AES-256-GCM),
   - `fetchIcal` (`src/lib/net/fetchIcal.ts`): conditional GET (`If-None-Match` / `If-Modified-Since`),
     manual redirect handling (≤3 hops), 20 s timeout, **SSRF check on every hop**
     (`src/lib/net/ssrf.ts` — http/https only, host allowlist `*.airbnb.*` + `*.booking.com` unless
     `ICAL_HOST_ALLOWLIST=off`, every resolved IP must be public),
   - short-circuit on `304` or an unchanged body hash,
   - `parseIcal` (`src/domain/ical/parse.ts`): `node-ical`, `VALUE=DATE` handled as civil dates,
     missing `DTEND` → +1 day, `DTEND <= DTSTART` clamped, status via
     `src/domain/ical/status.ts` `deriveStatus()`,
   - **echo pre-filter**: drop events whose UID starts with `woodside-<listingId>-`, or that are
     "block-shaped" *and* whose `start|end` exactly matches a range in this listing's own
     `GeneratedFeed.ranges`. A `CONFIRMED` event is never dropped by range match. Dropped UIDs +
     ranges are added to `protect` so their absence isn't later read as a cancellation,
   - **resolve to rooms**: FIXED listing → fan out to all mapped rooms; POOL listing (the 2BR Suite)
     → `allocateLeastContended` over the candidate pool, recorded as a `PooledAllocation`
     (`PROVISIONAL`),
   - **diff** (`src/domain/reconcile/diff.ts`): match on `(uid, roomId)`; classify NEW / MODIFIED /
     CANCELLED / unchanged; **truncated-feed guard** — if incoming distinct-event count drops
     more than `truncatedFeedDropPct` (default 50 %) below `FeedState.lastEventCount` (and previous ≥ 4),
     adds/updates apply but **cancellations are held back** and a `INVALID_FEED` notification is raised,
   - **apply** in one `$transaction`: upsert `PooledAllocation`, create/update/cancel `Reservation`
     rows, maintain the `FeedFingerprint` ledger, write `SyncEvent` lines,
   - write `FeedState` (etag, last-modified, body hash, event count, `nextFetchAt`, failure backoff
     60 s → 1800 s on error).
3. `src/domain/canonical/finalize.ts` `finalizeCanonical(prisma, roomIds)` — standalone-safe:
   - up to 3 passes of `reallocateProvisionalPools` (moves PROVISIONAL suite allocations only onto a
     *strictly* less-contended room set),
   - `detectConflicts` (§6),
   - `recomputeRoom` for each dirty room — `computeRoomCanonical` folds reservations + manual blocks
     + open-conflict ranges into blocked days over a ~24-month horizon (`24 * 31` days, window start
     `today − 1`), then diffs vs stored `AvailabilityBlock` rows and upserts/deletes,
   - `regenerateListingFeed` for every listing covering a dirty room.

**Export (outbound) pipeline** — `src/domain/outbound/`:

- `generate.ts` `generateListingIcs(prisma, listingId)` — builds one `.ics` from `AvailabilityBlock`:
  FIXED = union of mapped rooms' blocked days; POOL = own active-allocation dates **∪** dates where
  fewer than `poolUnitsPerBooking` candidate rooms are free. Days are coalesced into `[start,end)`
  ranges; each `VEVENT` is a generic `SUMMARY:Not available`, `id` = `woodside-<listingId>-<start>-<end>@sync`,
  fixed `DTSTAMP` (`new Date(0)`) so the bytes are stable for unchanged availability.
- `regenerate.ts` `regenerateListingFeed()` — persists `GeneratedFeed` (`body`, `ranges`, `etag`)
  and keeps `FeedFingerprint.emittedToListingIds` in sync so a block we emit is recognised as our
  own echo when it comes back through the other platform.
- **Serving**: `src/app/ical/[platform]/[token]/route.ts` `GET` — validates platform + `outboundToken`,
  per-token rate limit (120 / 5 min), returns the stored `GeneratedFeed.body` with
  `ETag` / `If-None-Match` → `304`. Builds the feed on first request if none is stored yet.

**The "outbound paused" safeguard** — implemented in exactly one place:
`src/app/ical/[platform]/[token]/route.ts` lines ~45–63. When
`PropertyConfig.outboundSyncEnabled` is `false` (the **default**), every valid feed URL returns a
hard-coded empty (`BEGIN:VCALENDAR … END:VCALENDAR`) fully-available calendar with
`ETag: "outbound-paused"` and header `X-Outbound-Sync: paused`. **Canonical state is never consulted
on that path**, so no internal block can leak out no matter what the engine computed. Everything
upstream (ingest, `finalizeCanonical`, `generateListingIcs`, `regenerateListingFeed`) keeps running
and keeps `GeneratedFeed` up to date — so flipping the flag to `true` takes effect on the platform's
next poll with **no recompute needed**. The flag is edited in Settings → Sync
(`PATCH /api/config { outboundSyncEnabled }`). While it is `false` the dashboard shows a persistent
terracotta banner and an Overview note.

### 6. Conflict-detection rules

- **Pure detector**: `src/domain/conflict/detect.ts` `findOverlaps(rows)` — pairwise per room; two
  rows conflict iff they have **different `sourceEventGroupId`** and their `[start,end)` ranges
  intersect. Rows sharing a group id (e.g. Entire-Lodge booking and its per-room rows, or a
  combined + individual listing for the same stay) never conflict. Pair ordering is by
  lexicographically smaller `id` (stable for the `Conflict` unique key).
- **What feeds it** (`finalize.ts` `detectConflicts`): only `Reservation` rows with
  `status = "CONFIRMED"`, `isEchoSuppressed = false`, `cancelledAt = null`. So a "not available"
  block vs a "not available" block is *not* a conflict (normal cross-calendar sync); only
  guest-vs-guest. Because `deriveStatus` maps **every non-cancelled Booking.com event to CONFIRMED**
  (its feed is opaque), any Booking hold can raise a conflict against an Airbnb booking.
- **Trigger points**: `detectConflicts` runs inside `finalizeCanonical`, which is called from
  (a) every sync pass (`runSyncPass`), (b) manual block / unblock, (c) `PATCH /api/conflicts/:id`,
  (d) `POST /api/pooled-allocations/:id/assign`.
- **Persistence**: a new `Conflict` (unique on `(reservationAId, reservationBId)`, status `OPEN`) plus
  a `WARN` `SyncEvent` and an `ERROR` `Notification`, all in one `$transaction`. Existing pairs are
  skipped (no re-raise).
- **Surfacing**: `Conflict` rows → `/api/conflicts` → `ConflictsView` (acknowledge / resolve);
  Overview "Open Conflicts" KPI + `ConflictCard`s; sidebar "Conflicts" badge; sticky banner while any
  is `OPEN`. **Fail-safe**: while a conflict is `OPEN` and `conflictWidensBlocks` is true (default),
  `computeRoomCanonical` adds the overlap range as an `IMPORTED_BLOCK`, so those dates stay blocked on
  every outbound feed until resolved. Resolving (`status = RESOLVED`, `resolvedAt` set) re-runs
  `finalizeCanonical`, which releases the widened dates and rebuilds feeds. The system **never**
  cancels a guest booking — the operator cancels the losing one on its platform (per `deploy/RUNBOOK.md`).

### 7. Entities / schema (as in code)

Enums: `Platform`, `Source`, `ListingKind`, `AllocationMode`, `AllocationStrategy`,
`PooledAllocationStatus`, `ReservationStatus`, `ReservationAllocationStatus`, `BlockReason`,
`ConflictStatus`, `SyncTrigger`, `SyncRunStatus`, `SyncEventLevel`, `NotificationKind`.

| Model | Key fields | Relationships |
|---|---|---|
| **PropertyConfig** | singleton (`id`); `name`, `timezone` (default `Asia/Tbilisi`), `pollIntervalSeconds` (180), `minStayDefault?`, `bufferDaysBefore/After` (0), `noSyncAlertMinutes` (30), `conflictWidensBlocks` (true), `unknownStatusBlocks` (true), `poolAutoReallocateProvisional` (true), `truncatedFeedDropPct` (50), **`outboundSyncEnabled` (false)** | — |
| **Room** | `id`, `name`, `slug` (unique), `description?`, `sortOrder` | → `ListingRoom[]`, `Reservation[]`, `AvailabilityBlock[]`, `Conflict[]` |
| **ListingMapping** | `id`, `platform`, `kind`, `listingName`, `allocationMode`, `poolUnitsPerBooking?`, `icalImportUrlEnc/Iv/Tag` (Bytes, AES-256-GCM), `icalImportUrlHint` (masked), `outboundToken` (unique), `isActive`. Unique `(platform, listingName)` | → `ListingRoom[]`, `FeedState?` (1:1), `GeneratedFeed?` (1:1), `Reservation[]`, `PooledAllocation[]` |
| **ListingRoom** | join `(listingId, roomId)` | FIXED = the rooms this listing occupies; POOL = the candidate pool |
| **FeedState** | PK `listingId`; `lastFetchAt?`, `lastSuccessAt?`, `lastEtag?`, `lastModified?`, `lastBodyHash?`, `lastEventCount?`, `consecutiveFailures`, `nextFetchAt`, `lastError?` (URL-redacted) | 1:1 `ListingMapping` |
| **PooledAllocation** | `id`, `sourceListingId`, `sourceEventGroupId` (unique), `externalUid`, `startDate/endDate` (`@db.Date`), `requiredRoomCount`, `candidateRoomIds[]`, `allocatedRoomIds[]`, `status` (PROVISIONAL/CONFIRMED/CANCELLED), `strategy`, `allocatedByUserId?`, `note?` | → `Reservation[]`; → `ListingMapping` |
| **Reservation** | `id`, `roomId`, `source`, `sourceListingId?`, `externalUid` (iCal UID — identity), `sourceEventGroupId`, `pooledAllocationId?`, `allocationStatus`, `startDate` (incl.) / `endDate` (excl.) `@db.Date`, `status`, `summary?`, `description?`, `icalCreatedAt?`, `icalLastModifiedAt?`, `fingerprint` (sha256 roomId\|start\|end), `isEchoSuppressed`, `firstSeenAt`, `lastSeenAt`, `cancelledAt?`. Unique `(sourceListingId, externalUid, roomId)`. **Manual block** = `source=MANUAL`, `sourceListingId=null`, `status=BLOCKED`, `externalUid = "manual:<uuid>"` | → `Room`, `ListingMapping?`, `PooledAllocation?`, `Conflict[]` (A/B), `AvailabilityBlock[]` (primary) |
| **AvailabilityBlock** | `id`, `roomId`, `date` (`@db.Date`), `reason` (RESERVATION / MANUAL / IMPORTED_BLOCK / UNKNOWN), `primaryReservationId?`, `contributingCount`, `computedAt`. Unique `(roomId, date)`. **The single derived projection — only blocked days exist; absence = available; fully recomputed each finalize (rows deleted when a day frees).** | → `Room`, `Reservation?` |
| **GeneratedFeed** | PK `listingId`; `body` (`.ics` text), `ranges` (JSON `[{start,end}]`), `etag`, `generatedAt` | 1:1 `ListingMapping` |
| **FeedFingerprint** | `id`, `fingerprint` (unique), `originSource`, `originListingId?`, `originExternalUid`, `canonicalGroupId`, `emittedToListingIds[]`, `active`, `firstEmittedAt?`, `lastSeenEchoAt?` | echo/loop-suppression ledger |
| **Conflict** | `id`, `roomId`, `reservationAId`, `reservationBId`, `overlapStart/End` (`@db.Date`), `status`, `note?`, `detectedAt`, `resolvedAt?`. Unique `(reservationAId, reservationBId)` | → `Room`, `Reservation` ×2 |
| **SyncLock** | single row `id = 1`; `holder?`, `acquiredAt?` — cross-process pass lock, stale after 10 min | — |
| **SyncRun** | `id`, `trigger`, `listingId?`, `roomId?`, `startedAt`, `finishedAt?`, `status`, `feedsAttempted/Succeeded`, `changesDetected`, `conflictsDetected`, `feedsRegenerated`, `error?` | → `SyncEvent[]` |
| **SyncEvent** | `id`, `syncRunId?`, `listingId?`, `roomId?`, `level`, `type` (string), `message`, `data?` (JSON), `createdAt` | → `SyncRun?` |
| **Notification** | `id`, `kind`, `level`, `title`, `body`, `data?`, `listingId?`, `roomId?`, `readAt?`, `createdAt` | in-app sink; no fan-out implemented |
| **AppUser** | `id`, `email` (unique), `passwordHash` (argon2id), `displayName?`, `isActive` | — |

Fixed topology (`prisma/seed.ts`): 1 property, **5 rooms**, **12 listings** — 5 Airbnb individual +
Airbnb "Entire 5BR Lodge" (FIXED, all 5 rooms) + Airbnb "2-Bedroom Family Suite" (POOL, units 2,
candidate pool rooms 1–4, never room 5) + 5 Booking.com room-type listings (one per room). Seed
`FeedState` rows exist with placeholder URLs.

### 8. Background jobs / scheduled tasks

- **Primary**: `.github/workflows/cron-sync.yml` — GitHub Actions `schedule: "*/20 * * * *"`
  (every 20 min, best-effort) + `workflow_dispatch`. It `curl`s `POST $SYNC_URL/api/cron/sync`
  with `Authorization: Bearer $CRON_SECRET`, holds the request open until the pass finishes, and
  treats **200** and **409** (lock held) as success. This wakes the auto-stopped Fly machine, runs
  one pass over due feeds, and lets it idle back to sleep. There is **no always-on worker on Fly**.
- **CI**: `.github/workflows/ci.yml` on push to `main` / PR — Postgres service, `prisma migrate deploy`,
  `typecheck`, `lint`, `test:coverage` (unit + integration, `src/domain` coverage gate 92/75/95/92),
  and a separate `e2e` job (`playwright test`). **CI does not deploy** — `fly deploy` is manual.
- **Legacy / self-host only**: `src/worker/main.ts` (`npm run worker`) — a long-lived loop that ticks
  every `WORKER_TICK_SECONDS` (default 30) and runs `runSyncPass({ trigger: "SCHEDULED" })`. Wired up
  only in `docker-compose.yml` / `deploy/compose.prod.yml`; not used by the Fly deployment.
- **In-process timers**: `src/lib/rateLimit.ts` runs a 60 s `setInterval` (`unref`ed) to prune its map.
- **Cross-process coordination**: the `SyncLock` table (`src/lib/pgLock.ts`) — `updateMany` guarded
  upsert; stale holder reclaimed after `SYNC_LOCK_STALE_MS` (10 min). Prisma is a singleton per process.
- No job queue, no BullMQ / cron library, no scheduled DB tasks.

### 9. Environment variables, secrets, deployment

**`src/lib/env.ts`** validates `process.env` once at import (Zod; throws on failure):

| Var | Rule | Used by |
|---|---|---|
| `DATABASE_URL` | URL | Prisma |
| `APP_URL` | URL, default `http://localhost:3000` | links |
| `NODE_ENV` | `development` \| `test` \| `production` | everywhere |
| `AUTH_SECRET` | ≥ 32 chars | iron-session cookie signing |
| `ENCRYPTION_KEY` | base64-encoded **exactly 32 bytes** — **permanent**, decrypts every stored feed URL | `src/lib/crypto.ts` |
| `CRON_SECRET` | ≥ 16 chars | `POST /api/cron/sync` bearer |
| `WORKER_TICK_SECONDS` | positive int, default 30 | legacy worker only |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD_HASH` | optional | `npm run db:seed` only |
| `ICAL_HOST_ALLOWLIST` | `off` disables the SSRF host allowlist | `src/lib/net/ssrf.ts` (read via `process.env`, not in the schema) |

- **The 12 iCal import URLs are not env vars** — they live in `ListingMapping` encrypted
  (AES-256-GCM: `enc` / `iv` / `tag` Bytes columns), entered via Settings. `icalImportUrlHint` is a
  masked display string. `src/lib/log.ts` `redact()` strips URLs and secret-shaped keys from anything
  logged or persisted (`FeedState.lastError`, `SyncEvent.message`).
- **Local**: `.env` (gitignored) from `.env.example`; `npm run gen-secrets` + `npm run hash-password`.
- **Production (Fly.io)**: `fly secrets set …` for `AUTH_SECRET`, `ENCRYPTION_KEY`, `CRON_SECRET`,
  `ADMIN_*`; `DATABASE_URL` set by `fly postgres attach`. `fly.toml`:
  single `web` process (`npm run start`), `shared-cpu-1x` / 512 MB, `auto_stop_machines = "stop"` +
  `auto_start_machines` + `min_machines_running = 0` (scale to zero), `/healthz` HTTP check,
  `[deploy].release_command = "npx prisma migrate deploy"`, `strategy = "rolling"`, `kill_timeout = "30s"`.
  `Dockerfile`: `node:22-slim`, multi-stage (`deps` → `build` → `runtime`), **not** Next standalone
  output (keeps `tsx` + full `node_modules` so the worker image works too), build passes
  schema-valid placeholder secrets to `next build`.
- **Self-host alternative**: `docker-compose.yml` (dev Postgres) and `deploy/compose.prod.yml`
  (web + worker + postgres + Caddy). `deploy/DEPLOY.md`, `deploy/FLY.md`, `deploy/RUNBOOK.md`,
  `deploy/backup/`, `deploy/monitoring/`.
- **Not deployed automatically** — everything since the Phase-1 redesign has been pushed to `main`
  but `fly deploy` has not been run (see gap #7).

### 10. Visual / UI conventions (exact values)

All tokens are CSS variables in **`src/app/globals.css`** (`:root`), surfaced as Tailwind colours in
**`tailwind.config.ts`**. `color-scheme: light` only (no dark mode).

| Token | Hex | Role |
|---|---|---|
| `--charcoal` | **`#16241e`** | **dark forest-green sidebar / bottom nav / cover blocks**; Tailwind `bg-charcoal` |
| `--pine` / `--pine-hover` | `#2c4a3e` / `#365a4b` | active/selected nav item, primary buttons |
| `--moss` / `--moss-hover` | `#455c3c` / `#50694a` | deep green for any *text-bearing* block background (always cream text) |
| `--sage` / `--sage-hover` / `--sage-wash` | `#8f9c7e` / `#7f8d6d` / `#e2e4d7` | **accent only** — dividers, dots, hover borders, tint fills; never a solid text background |
| `--linen` | **`#ede7d9`** | **page / "cream" background** (`bg-linen`); also `--cream` text-on-dark |
| `--card` | `#f7f2e7` | card surface (warm ivory, lifts off linen) |
| `--card-sunken` | `#e5dcc7` | wells, code blocks, inactive (`bg-surface-sunken`) |
| `--border` | `#d9cfb6` | warm hairline (`border-border`) |
| `--terracotta` | `#c86034` | attention (paused banner, conflict banner) |
| `--ochre` | `#d99b26` | highlight |
| `--danger` | `#b23b34` | critical only |
| `--ink` / `--ink-muted` / `--ink-subtle` | `#1b2721` / `#58614f` / `#8a8a78` | text on light |
| `--cream` / `--cream-muted` / `--cream-subtle` | `#ede7d9` / `rgba(...,.7)` / `rgba(...,.45)` | text on dark |
| `--channel-airbnb` / `--channel-booking` / `--channel-manual` | `#b45f57` / `#4a6491` / `#7c776e` | per-source colour coding |
| `--shadow-ambient` | `0 12px 40px rgba(22,36,30,0.07)` | `shadow-ambient` (and `ambient-lg`) |

**Fonts** (loaded via one Google Fonts `<link>` in `src/app/layout.tsx`):
- **Headings / display / hero numbers → `Fraunces`** (variable serif, `opsz` axis,
  `font-variation-settings: "SOFT" 40, "WONK" 0`, `letter-spacing: -0.012em`). Applied to
  `h1–h4` and `.font-display`.
- **UI / body / data → `Inter`** (`font-feature-settings: "cv05","ss01"`).
- **Mono / code / IDs → `JetBrains Mono`**.
- `.tabular` / `.tabular-nums` → `font-variant-numeric: tabular-nums` for every metric.

**Layout**: `borderRadius` `xl 0.75rem` / `2xl 1rem` / `3xl 1.5rem`; `keyframes/animation pulse-ring`
(used by `loading.tsx`); `:focus-visible` outline `2px solid var(--pine)`. `AppShell` is the only
chrome — fixed 248 px charcoal sidebar on `lg`, mobile bottom nav, sticky translucent header
(`bg-linen/90` + `backdrop-blur-sm`), the alert banner **in normal flow** below the header (not
sticky — fixed in `d09461d`). Legacy Tailwind aliases (`bg`, `surface`, `line`, `ok`/`warn`/`crit`,
`airbnb`/`booking`, `ink-on-brand`) remain so `ui.tsx` still renders. Favicon: `src/app/icon.png`
(+ `apple-icon.png`) — navy mountain mark on a cream field. `public/logo-mark.png` /
`public/logo-login.png` used in the sidebar, login, and loading splash.

---

## Part 2 — Technical audit

### A. What works today (feature by feature, plain language)

- **Sign-in.** One shared admin account. Email + argon2id password, 30-day signed cookie,
  brute-force rate limit. Sign-out clears it. No signup/reset/MFA/roles.
- **Listing & room setup (Settings).** Create/edit/delete the 5 rooms and 12 listing mappings;
  map each listing to its room(s); set a listing's allocation mode (fixed fan-out vs 2-room pool).
  Delete is blocked when a room is still mapped or has active reservations.
- **Import feed management.** Paste a source iCal URL; it is SSRF-checked (only Airbnb/Booking hosts,
  no private IPs), encrypted, and stored. The URL is never shown again — only a masked hint,
  a "replace" box, and a **server-side raw-feed viewer** for inspection. Replacing a URL forces a
  full re-fetch next pass.
- **Outbound feed URLs.** Each listing has a stable capability URL
  `/ical/<platform>/<token>.ics`. Copy it into the platform's calendar-import slot. "Rotate token"
  invalidates the old URL immediately (returns 404).
- **Scheduled sync.** Every ~20 min a GitHub Action pings `/api/cron/sync`; the server fetches every
  due feed (conditional GET, ETag/last-modified/body-hash short-circuits, exponential backoff on
  failure), parses it, resolves each event to physical rooms, diffs against what's stored, and writes
  `Reservation` / `PooledAllocation` rows. A truncated-looking feed still applies adds/updates but
  **holds back cancellations** and warns. Manual "Sync all now" and per-feed "Sync now" do the same
  on demand.
- **2-Bedroom Suite allocation.** A Suite booking occupies 2 of rooms 1–4, chosen automatically as
  the least-contended pair; provisional allocations are re-placed if a *strictly* better pair opens
  up (never on a tie, so a no-op sync never reshuffles). The operator can pin the exact rooms from
  the Calendar drawer (`/api/pooled-allocations/:id/assign`), which marks it CONFIRMED and stops
  auto-moves.
- **Canonical availability.** After any change, each affected room's blocked days are recomputed from
  its reservations + manual blocks + any open-conflict range, with priority
  RESERVATION > MANUAL > IMPORTED_BLOCK > UNKNOWN, confirmed guest bookings widened by the configured
  buffer days. Result is stored as one `AvailabilityBlock` row per blocked day (unique per room+date).
- **Outbound feed generation.** Each listing's `.ics` is the union of its rooms' blocked days (a Suite
  listing also blocks when its pool is too contended), coalesced into generic "Not available" events
  with no room/guest/platform identifiers and a fixed timestamp so unchanged availability produces
  byte-identical output. Stored as `GeneratedFeed`, served with ETag/304.
- **Echo / loop suppression.** Blocks the app emits are tagged (UID namespace + a fingerprint ledger
  of which listings they were emitted to). When the other platform re-exports one of our blocks, it
  is dropped before it can become a phantom reservation, and its disappearance later is not read as a
  cancellation. A real `Reserved`/CONFIRMED event is never suppressed by a range match.
- **Conflict detection.** Guest-booking-vs-guest-booking overlaps on the same physical room become
  `Conflict` rows (both bookings kept). While open, those dates are force-blocked on every feed so no
  third booking lands. The operator cancels the losing booking on its platform, then Acknowledges /
  Resolves here; resolving releases the widened block and rebuilds feeds.
- **Outbound safety switch.** `outboundSyncEnabled` defaults **off**: every outbound feed serves an
  empty fully-available calendar and the engine's computed blocks are never served. Inbound sync and
  the whole dashboard keep working. This is the current production state after the earlier
  block-real-rooms incident.
- **Overview** — real-data command centre: sync health, open conflicts, next-30-day occupancy %,
  rooms occupied today, per-room 30-day occupancy bars, per-channel (Airbnb / Booking) feed health,
  one-click "resolve conflict" / "retry feed" / "sync all". Two clearly-marked roadmap placeholders
  (Market Intelligence, Platform Updates) with no fabricated numbers.
- **Calendar** — month grid of all 5 rooms per day with the per-day sellable count; source-coloured
  fills; a day detail (bottom sheet on mobile) with source/dates/UID/status and the Suite
  reassign control.
- **Inventory** — month grid of "N rooms sellable" per night, tap a day for the room-by-room
  breakdown; ambiguous imported/unknown holds are shown but **not** subtracted from the sellable count.
- **Conflicts** — incident list (what / why / risk / action), Acknowledge + Resolve, "show resolved".
- **Sync Log** — last 40 runs (filter events by run), paginated event stream with copy-to-clipboard.
- **Settings** — Property (name, timezone), Rooms (CRUD), Channels (per-listing: mapping chips,
  masked import URL + replace, outbound URL + copy + rotate, raw-feed viewer, active toggle, add
  listing), Sync (the outbound safety switch + all `PropertyConfig` tuning knobs).
- **Notifications** — rows are written for feed failures, invalid/truncated feeds, unreachable
  sources, conflicts, pool reallocations; surfaced only as the header bell's unread count (links to
  the Sync Log). No list UI, no email/Telegram delivery.
- **Ops** — `/healthz` + `/api/health`; `deploy/RUNBOOK.md` covers token rotation, URL replacement,
  conflict response, forcing a resync, and clearing a stuck `SyncLock`.

### B. Critical files / modules (handle with maximum care)

Ranked by blast radius. A regression in the top group can silently mis-state availability on live
platforms.

**Tier 1 — availability correctness & outbound safety**

| File | Why it's critical |
|---|---|
| `src/app/ical/[platform]/[token]/route.ts` | The **only** enforcement point of the outbound-paused safeguard. Any change to the early-return logic, the `outboundSyncEnabled` check, or `PAUSED_BODY` risks serving real blocks to Airbnb/Booking. |
| `src/domain/ingest/runFeedSync.ts` | Fetch→parse→resolve→diff→apply for one feed, **plus the echo pre-filter and the FeedFingerprint ledger writes**. The `CONFIRMED`-never-suppressed carve-out (lines ~236–248 and ~452–459) is the guardrail that stopped real bookings being eaten as echoes. |
| `src/domain/ical/status.ts` `deriveStatus` / `looksLikeReservation` | Decides reservation vs block vs cancelled from opaque feed text. The "any non-cancelled Booking.com event = CONFIRMED" rule and the `RESERVED_RE` / `BLOCKED_RE` heuristics drive both conflict detection and echo classification. |
| `src/domain/canonical/compute.ts` `computeRoomCanonical` | The fold: priority ranking, buffer-day widening (guest bookings only), `conflictWidensBlocks`, `unknownStatusBlocks`. Off-by-one here shifts blocked dates on every feed. |
| `src/domain/canonical/finalize.ts` | Orchestrates pool self-heal → conflict detection → `AvailabilityBlock` upsert/delete → feed regeneration, over a 24-month horizon. Called from 4 entry points; it is the shared "make everything consistent" step. |
| `src/domain/outbound/generate.ts` + `regenerate.ts` | Turn canonical state into the served `.ics` and keep the echo ledger in sync. The POOL contention branch and `coalesceDates` are subtle; `FIXED_STAMP` is what makes output deterministic. |
| `src/domain/reconcile/diff.ts` | NEW/MODIFIED/CANCELLED classification, the **truncated-feed guard**, and the `protect` set that stops suppressed echoes being read as cancellations. |

**Tier 2 — supporting invariants**

| File | Why |
|---|---|
| `src/domain/conflict/detect.ts` | Pure overlap pairing; the same-`sourceEventGroupId` exclusion prevents an Entire-Lodge/combined booking from "conflicting" with its own per-room rows. |
| `src/domain/resolve/pool.ts` + `reallocate.ts` + `contention.ts` | Deterministic, strictly-monotonic pool allocation. `shouldReallocate` returning true on a tie would cause room churn on every sync. |
| `src/domain/resolve/ids.ts` | `sourceEventGroupId` and `reservationFingerprint` definitions — changing the hash input invalidates every stored fingerprint and breaks echo suppression until feeds re-settle. |
| `src/lib/net/ssrf.ts` + `fetchIcal.ts` | The only thing between "fetch a feed" and "fetch an internal URL". Per-hop re-check matters. |
| `src/lib/crypto.ts` + `ENCRYPTION_KEY` | Losing/rotating the key makes every stored import URL undecryptable. |
| `src/lib/pgLock.ts` | Prevents overlapping sync passes corrupting the diff. Weakening the stale-reclaim window risks a wedged lock or a double-run. |
| `src/lib/dates.ts` | `toDbDate` / `isoFromDb` pin `@db.Date` columns to UTC midnight. Every date comparison in the codebase assumes this. |
| `prisma/schema.prisma` | `AvailabilityBlock (roomId,date)` unique, `Reservation (sourceListingId,externalUid,roomId)` unique, `Conflict (reservationAId,reservationBId)` unique — the upsert/dedup logic depends on these exact constraints. |

**Tier 3 — read models (safe to change independently, but the source of on-screen numbers)**
`src/domain/inventory.ts`, `src/domain/commandCenter.ts`, `src/domain/overview.ts` (legacy).

### C. Current data model (as built)

Relationship map (→ = "has many" unless noted):

```
PropertyConfig (singleton, incl. outboundSyncEnabled)

Room ─┬─ ListingRoom ──┬── ListingMapping ─┬─ FeedState (1:1)
      │                 │                    ├─ GeneratedFeed (1:1)
      │                 │                    ├─ Reservation   (sourceListingId, nullable)
      │                 │                    └─ PooledAllocation
      ├─ Reservation ───┼── PooledAllocation (nullable link)
      │                 └── Conflict (reservationA / reservationB)
      ├─ AvailabilityBlock ── Reservation (primaryReservationId, nullable)
      └─ Conflict

FeedFingerprint         (standalone ledger; keyed by fingerprint string)
SyncRun → SyncEvent
Notification            (standalone)
SyncLock                (single row)
AppUser                 (standalone)
```

Facts that matter for new work:

- **`AvailabilityBlock` is not history.** It is a *current* projection: only blocked days exist,
  rows are deleted the moment a day becomes free, and `computedAt` is just "last recomputed".
  There is no stored record of what availability *was* on a past date.
- **No money anywhere.** No nightly rate, ADR, revenue, payout, currency, or fee column on any model.
  `PropertyConfig.minStayDefault` exists but is effectively unused.
- **`Reservation` carries some lifecycle time-series** — `firstSeenAt`, `lastSeenAt`, `cancelledAt`,
  `createdAt`, `updatedAt`, `icalCreatedAt`, `icalLastModifiedAt` — but no price, no guest count, no
  length-of-stay derived field, and cancelled rows are kept (soft-cancel via `cancelledAt` + status).
- **`SyncRun` / `SyncEvent` are the only real time-series** and they are operational, not analytical
  (no retention/rollup; `SyncEvent` grows unbounded).
- **`Notification`** is a written-but-barely-surfaced sink; `NotificationKind` already enumerates
  richer events than the UI shows.
- **Dates** are civil `YYYY-MM-DD`, `endDate` exclusive, everything in `PropertyConfig.timezone`.
- **No `updatedAt`/audit trail** on `PropertyConfig` edits, manual blocks, or conflict resolutions
  beyond `resolvedAt` and Prisma's `updatedAt`.
- **No multi-property** — `PropertyConfig` is a hard singleton (`id = "singleton"`), rooms/listings
  are global. Schema comments note "one row per Property when multi-property lands".

### D. Where new functionality would naturally hook in

Given the current architecture — one Next app, a framework-free `src/domain/**` core, `finalizeCanonical`
as the single "settle everything" step, and read models feeding the dashboard — each requested area has
a clear seam. **These are integration points, not designs to build now.**

**1. Historical daily snapshots**
- *Producer*: a new snapshot step at the end of `runSyncPass` (after `finalizeCanonical`), and/or a
  separate scheduled endpoint (`POST /api/cron/snapshot`) called once per day by a second GitHub
  Actions schedule (the cron pattern already exists in `cron-sync.yml`).
- *Source of truth*: `buildInventory(prisma, {from: today, to: today+N})` already produces exactly the
  per-day, per-room shape worth snapshotting (sellable count, per-room `occupiedBy` category/source).
- *Storage*: a new append-only table (e.g. `AvailabilitySnapshot` keyed by `(date, capturedForDate, roomId)`
  or a per-day JSON blob) — deliberately *outside* the recompute path so it is never deleted like
  `AvailabilityBlock`.
- *Consumer*: a new read model alongside `commandCenter.ts`; a new dashboard section or an added
  Inventory view mode.

**2. Revenue / analytics layer**
- *Missing input*: there is no price data. This needs either a manual per-listing/per-date rate entry
  (new `RatePlan` / `NightlyRate` table + Settings UI + `/api/rates`) or ingestion of rates from a
  channel manager / the platforms (not available via iCal). Decision required (gap #A).
- *Derivation*: once rates + the historical snapshots (#1) exist, occupancy %, ADR, RevPAR,
  booking-lead-time, and length-of-stay are pure functions over `Reservation` + snapshots — a new
  `src/domain/analytics/*.ts` module (framework-free, unit-testable like the rest of `domain`).
- *Consumer*: a new "Analytics" sidebar entry (add to `AppShell.NAV`) with its own page + read model;
  or panels on Overview.
- *Note*: `Reservation` already distinguishes real guest bookings (`status CONFIRMED`, non-echo,
  `source`/`sourceListing`) from blocks, so "bookings" vs "blocks" is queryable today.

**3. Competitor tracking**
- *Nature*: entirely external data; nothing in the current ingestion pipeline touches it. iCal cannot
  provide it.
- *Producer*: a new scheduled fetcher (`POST /api/cron/competitors` on its own GitHub schedule) hitting
  a chosen data source (manual entry, a scraping service, or a pricing API — decision, gap #B).
- *Storage*: new `CompetitorProperty` + `CompetitorRateObservation` tables, fully isolated from the
  sync engine.
- *Consumer*: replace the existing `RoadmapCard` "Mestia Market Intelligence" placeholder on Overview
  (`OverviewView.tsx`) with a real panel + read model. The placeholder was built for exactly this.

**4. External demand signals (weather / holidays / events)**
- *Producer*: a scheduled fetcher per signal (`/api/cron/signals`), each calling a public API
  (weather, a holidays API, a local-events source). SSRF allowlist in `ssrf.ts` currently permits only
  Airbnb/Booking hosts — new outbound hosts would need an explicit, separate allowlist (do **not**
  loosen the iCal one).
- *Storage*: a generic `DemandSignal` table (`kind`, `date`, `value`, `payload JSON`, `source`,
  `fetchedAt`) so new signal types don't need migrations each time.
- *Consumer*: a read model that joins signals to the date axis already used by Calendar/Inventory;
  feeds the AI layer (#5) and a Calendar overlay.

**5. AI-generated recommendation layer**
- *Inputs*: the historical snapshots (#1), analytics (#2), competitor data (#3), demand signals (#4),
  and current `AvailabilityBlock` / `Reservation`.
- *Producer*: a new server module (`src/domain/recommend/*` for pure scoring + a thin
  `src/lib/ai/*` adapter for any model call — model calls are **not** framework-free, keep them out of
  `domain`). Triggered on a schedule or on demand from the dashboard.
- *Storage*: a `Recommendation` table (`kind`, `targetDateRange`, `roomId?`, `payload`, `rationale`,
  `status`, `createdAt`) — status ties into the approval workflow (#6).
- *Consumer*: a new "Recommendations" section; recommendations must be **advisory only** and must not
  write to `Reservation` / `AvailabilityBlock` / `PropertyConfig` directly — they flow through #6.
- *Guardrail*: nothing AI-generated should ever be able to flip `outboundSyncEnabled` or emit a block.

**6. Approval workflow**
- *Shape*: a generic `ApprovalRequest` table (`kind`, `payload` = the proposed change, `requestedBy`,
  `status` OPEN/APPROVED/REJECTED/APPLIED, `decidedBy`, `decidedAt`, `appliedAt`, `result`).
- *Producer*: recommendation layer (#5), or any future "suggested change" (e.g. suggested manual block).
- *Applier*: on approve, a typed handler per `kind` performs the real mutation via the **existing**
  endpoints/domain functions (`/api/rooms/:id/block`, `PATCH /api/config`, etc.) so all current
  invariants and `finalizeCanonical` calls still run. Never bypass them.
- *Consumer*: an "Approvals" inbox in the dashboard; the header bell / `Notification` sink is the
  natural place to surface pending requests (it already carries an unread count).
- *Auth note*: there is only one admin role today. A true "requester vs approver" split needs a role on
  `AppUser` (gap #C).

**Cross-cutting**: every one of these is additive — new tables, new `src/domain/*` modules, new
`/api/*` routes, new `AppShell.NAV` entries and read models. None requires touching `runFeedSync`,
`generate.ts`, `finalize.ts`, `compute.ts`, `detect.ts`, or the `/ical` route, and none should.

### E. Migrations likely needed (described, not written)

Project convention: edit `prisma/schema.prisma`, run `npm run db:migrate` (`prisma migrate dev`) to
generate a timestamped folder under `prisma/migrations/` containing Prisma-authored `migration.sql`;
CI runs `prisma migrate deploy`; Fly runs it via `release_command` on deploy. Migrations to date are
purely additive (new tables, one added column). Keep that pattern: **additive only, one migration per
coherent change, no destructive edits to existing sync tables.**

Anticipated, by feature:

| Feature | New tables / columns (indicative) | Notes |
|---|---|---|
| Historical snapshots | `AvailabilitySnapshot` (or `DailySnapshot` with JSON) — `snapshotDate`, `forDate`, `roomId`, `state`, `category`, `source`; indexes on `(forDate)`, `(snapshotDate)` | Append-only. No FK cascade from `Room` delete that would erase history (use `onDelete: SetNull` or keep `roomId` as a plain string). |
| Revenue / rates | `NightlyRate` (`roomId` or `listingId`, `date`, `amountMinor`, `currency`, `source`); optional `Reservation` additions: `nightlyRateMinor?`, `nightsCount?`, `guestCount?` | New columns on `Reservation` must be nullable with no default backfill logic in the migration. |
| Analytics | usually none — derived. Possibly a `MetricRollup` cache table if queries get heavy. | Prefer computing in a `domain/analytics` module first. |
| Competitor tracking | `CompetitorProperty`, `CompetitorRateObservation` (`competitorId`, `date`, `amountMinor`, `currency`, `observedAt`, `source`) | Fully isolated; no FKs into the sync schema. |
| Demand signals | `DemandSignal` (`kind`, `date`, `numericValue?`, `payload JSON`, `source`, `fetchedAt`); unique `(kind, date, source)` | One generic table avoids a migration per signal type. |
| AI recommendations | `Recommendation` (`kind`, `dateStart`, `dateEnd`, `roomId?`, `payload JSON`, `rationale`, `status`, `modelRef?`, timestamps) | + a `RecommendationKind` enum. |
| Approval workflow | `ApprovalRequest` (`kind`, `payload JSON`, `status`, `requestedByUserId`, `decidedByUserId?`, `decidedAt?`, `appliedAt?`, `result JSON?`); `ApprovalStatus` enum | If a requester/approver split is wanted: add `role` (enum) to `AppUser` — nullable/defaulted so existing rows stay admin. |
| Notification delivery (if built) | `Notification` additions: `deliveredAt?`, `channel?`; or a `NotifierConfig` table | The `NotificationKind` enum is already broad. |

New `NotificationKind` / `SyncTrigger` enum values are additive `ALTER TYPE ... ADD VALUE`
migrations — safe, but note Postgres restrictions on using a new enum value in the same transaction.

**Do not**: add columns to `AvailabilityBlock`, `GeneratedFeed`, `FeedFingerprint`, `FeedState`,
`SyncLock`, or change any existing unique constraint on `Reservation` / `Conflict` /
`AvailabilityBlock` without a dedicated, separately-reviewed migration — the ingest/finalize/outbound
code hard-depends on their current shape.

### F. Specific risks to existing behaviour, and the safety nets to have first

**F1. Airbnb / Booking.com iCal import**
- *Risks*: changing `deriveStatus` / `looksLikeReservation` regexes silently reclassifies real
  bookings as blocks (or vice-versa); changing `reservationFingerprint` / `sourceEventGroupId` hash
  inputs invalidates every stored fingerprint and breaks echo suppression and conflict grouping until
  feeds re-settle; changing the `(uid, roomId)` match key in `diff.ts` turns date shifts into
  create+cancel churn; loosening the truncated-feed guard lets a briefly-empty feed cancel everything;
  altering `parseIcal` date handling shifts every imported range by a day.
- *Nets*: unit tests already cover `parse` (+ `parse-quirks`), `status`, `diff`, `ids`, `ssrf`,
  `fetchIcal`; integration tests cover `runFeedSync`, `reconcile`, `feed-failures`, `loop`. Add a
  fixture + assertion for any new feed shape *before* touching the heuristics. Keep the
  `src/domain` coverage gate green. For a live change, compare `GeneratedFeed.ranges` before/after on
  a copy of prod data and diff them; keep `outboundSyncEnabled = false` until verified.

**F2. Outbound availability sync**
- *Risks*: any edit to `src/app/ical/[platform]/[token]/route.ts` that reorders or weakens the
  `outboundSyncEnabled` early-return can serve real blocks to the platforms (the exact failure mode of
  the prior incident); changing `coalesceDates` / `FIXED_STAMP` breaks byte-stability so platforms see
  constant "changes"; the POOL contention branch in `generate.ts` is easy to get wrong (blocking the
  Suite when the pool is fine, or not blocking when it's contended); `regenerate.ts` mismanaging
  `emittedToListingIds` breaks echo suppression app-wide.
- *Nets*: `outbound` + `rfc5545` unit tests and the `outbound` integration test. Add a test that the
  `/ical` route returns the empty calendar whenever `outboundSyncEnabled` is false, regardless of
  stored `GeneratedFeed`. Treat `outboundSyncEnabled` as the feature flag it already is — keep it
  false through any outbound-touching change and re-enable deliberately per `deploy/RUNBOOK.md`.
  Consider a staging Fly app with its own DB before re-enabling on prod.

**F3. Manual blocks**
- *Risks*: manual blocks are `Reservation` rows (`source=MANUAL`, `status=BLOCKED`,
  `externalUid="manual:<uuid>"`, `sourceListingId=null`). Code that assumes every `Reservation` has a
  `sourceListing`, or that filters on `source in (AIRBNB,BOOKING)`, will drop them. `unblock` is a
  soft-cancel (`status=CANCELLED`); a hard delete would orphan `AvailabilityBlock.primaryReservationId`.
  Both endpoints must keep calling `finalizeCanonical([roomId])` or the block never reaches feeds.
- *Nets*: the `canonical` integration test exercises manual blocks. Any new writer of manual blocks
  must go through `/api/rooms/:id/block` (or replicate its `finalizeCanonical` call + fingerprint).

**F4. Imported holds (`IMPORTED_BLOCK` / `UNKNOWN`)**
- *Risks*: `buildInventory` deliberately does **not** count these toward "sold out"; `commandCenter`
  maps them to `blocked` (not `reserved`). Changing that reintroduces the false "sold out" days the
  comment in `inventory.ts` describes. `unknownStatusBlocks` and `conflictWidensBlocks` toggles in
  `PropertyConfig` change what `computeRoomCanonical` blocks — flipping them affects every outbound feed.
- *Nets*: `inventory` integration test; `canonical` unit + integration tests cover the toggles. Keep
  the "counts as unavailable" set (`INDIVIDUAL/ENTIRE_LODGE/POOL_SUITE/MANUAL_BLOCK`) explicit and tested.

**F5. Conflict detection**
- *Risks*: broadening the query beyond `status=CONFIRMED` + non-echo + non-cancelled turns normal
  cross-calendar blocks into false conflicts; removing the `sourceEventGroupId` exclusion makes an
  Entire-Lodge/combined booking "conflict" with its own per-room rows; changing the pair-id ordering
  breaks the `(reservationAId, reservationBId)` unique key and can create duplicate conflicts;
  forgetting that resolving must re-run `finalizeCanonical` leaves dates blocked forever.
- *Nets*: `conflict` unit test + `orchestration` integration test. Add a regression test for any new
  conflict category. Verify `conflictWidensBlocks` still releases on resolve.

**F6. Sync Log**
- *Risks*: it is the only forensic record. `SyncEvent` has no retention — a much higher event volume
  (e.g. from new schedulers) will bloat the table and slow `/api/logs`. Renaming `SyncEvent.type`
  strings breaks the run/level/type filters and the Overview "last sync" summary. `SyncEvent.message`
  and `FeedState.lastError` must stay URL-redacted (`redactStr`) — a new log line that interpolates a
  raw feed URL leaks a credential.
- *Nets*: `log` unit test covers `redact`. Add an index/retention plan before increasing event volume.
  Keep all new log writes going through `redactStr` / the `logEvent` helper.

**General nets to establish before any Tier-1 change**
- A **staging environment** (second Fly app + DB, or a local prod-data copy) — there is none today.
- A **prod-data dry run**: load a DB snapshot, run the change, diff `AvailabilityBlock` and
  `GeneratedFeed.ranges` before/after.
- Keep `outboundSyncEnabled = false` as the master kill-switch during the change window.
- Never merge a Tier-1 change that drops `src/domain` coverage below the gate.
- Because `fly deploy` is manual and CI does not deploy, decide explicitly when a verified change ships.

### G. Gaps & ambiguities needing a decision before implementation

- **#A — Rate/revenue data source.** There is no price data and iCal cannot supply it. Options:
  (a) manual rate entry in Settings, (b) import from a channel manager, (c) a pricing API. Analytics
  and AI recommendations both depend on this. *Which?*
- **#B — Competitor data source.** Manual entry, a third-party scraping/market-data service, or a
  pricing API? Affects legality, cost, and schema.
- **#C — Roles / multi-user.** Today there is exactly one admin account and no role column. An
  approval workflow with a real "requester vs approver" split needs at least a `role` on `AppUser`.
  Is a single operator who both proposes and approves acceptable for v1?
- **#D — Snapshot cadence & retention.** Once per day at a fixed local time? Every sync pass? How long
  are snapshots kept, and at what per-day granularity (per-room vs property totals)?
- **#E — Second scheduler.** New periodic jobs (snapshots, competitors, signals, recommendations) each
  need a trigger. Add more GitHub Actions schedules (cheap, best-effort, disabled after 60 days idle),
  move to cron-job.org, or reintroduce an always-on worker (costs ~\$2/mo, contradicts the current
  scale-to-zero design)? The Fly machine also auto-stops, so each new job wakes it.
- **#F — Outbound re-enable plan.** `outboundSyncEnabled` is still `false` in production. Any analytics
  built on "what we served" assumes it's on. Is re-enabling in scope, and does it need a staging app
  and the Booking.com HTTP-400 issue resolved first (noted as an open item in earlier sessions)?
- **#G — Multi-property.** Schema comments anticipate it (`PropertyConfig` "one row per Property
  when multi-property lands"). Are any of the new features expected to be multi-property, or is this
  permanently a single-property tool? This changes every new table's key.
- **#H — AI model & data boundaries.** Which model/provider, and what data may leave the box
  (guest UIDs, dates, rates)? Recommendations must be advisory-only and routed through the approval
  workflow — confirm they never write availability directly.
- **#I — External-host allowlist.** `ssrf.ts` currently permits only Airbnb/Booking hosts. New
  fetchers (weather/holidays/competitors/AI) need their own explicit allowlist entries — the iCal
  allowlist must not be widened. Confirm the list of hosts per feature.
- **#J — `SyncEvent` retention.** No pruning today. Agree a retention window / rollup before adding
  schedulers that raise event volume.
- **#K — Legacy cleanup (optional, not blocking).** `buildOverview` + `/api/overview` are unused;
  `src/worker/main.ts` + the compose `worker` service are not used by the Fly deployment;
  `ui.tsx` `Button`/`Field`/`inputCls`/`Card`/`Pill` are now unreferenced. Leave as-is, or remove in a
  separate housekeeping pass?

---

*End of audit. No code, migrations, or tests were added in this pass.*
