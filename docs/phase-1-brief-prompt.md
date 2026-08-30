# Claude Code Prompt — Phase 1: Research & Architecture
## Project: Cottage Woodside Airbnb ↔ Booking.com Calendar Sync (Room-Level)

Copy everything below into Claude Code as your first message for this project.

---

I want to build a personal calendar synchronization system for my own vacation rental property, "Cottage Woodside" (Mestia, Georgia), using this VS Code / Claude Code environment.

## Important context about my actual listing structure

This is NOT a single property with one Airbnb calendar and one Booking.com calendar. My real setup is:

- The property has 5 physical rooms.
- On **Booking.com**, each room is its own room-type listing (5 room listings), matching the 5 physical rooms.
- On **Airbnb**, the same 5 rooms are exposed as: 5 individual room listings (Woodside #1–#5), PLUS a combined "Entire 5BR Lodge" listing, PLUS a combined "2-Bedroom Family Suite" listing. The combined listings are NOT separate inventory — they represent the same underlying 5 rooms in different groupings.
- So the true unit of availability is the **room**, not the "property." A booking on the "Entire Lodge" listing blocks all 5 rooms simultaneously; a booking on the "2BR Suite" blocks 2 specific rooms; a booking on "Woodside #3" blocks only room 3.
- Each of these 7 listings (5 Airbnb individual + Entire Lodge + 2BR Suite) has its OWN Airbnb iCal export URL. Booking.com gives me 5 iCal export URLs, one per room-type.
- I want the system to treat "room" as the canonical availability unit, and treat each Airbnb/Booking.com listing as a "view" that maps to one or more rooms.

This changes the architecture from a simple "1 Airbnb feed ↔ 1 Booking.com feed" model to a **room-to-listing mapping model**, where:
- A reservation from any listing's iCal feed must be resolved to the specific room(s) it occupies.
- Canonical availability is computed per room, per date.
- Outbound generated iCal feeds must be produced per listing (not per property), and a listing's outbound feed must reflect the union of blocked status across all rooms it covers.

Please treat this room-to-listing mapping as a first-class part of the data model from the start — don't bolt it on later.

## The main goal

Synchronize Airbnb and Booking.com availability through a central calendar application, minimizing the delay between a new booking on one platform and the blocking of the corresponding room(s)/dates on the other platform.

This is a **personal MVP** for my own property — not a commercial SaaS, not multi-tenant, not production-scale yet. But it should be architected so multi-property support could be added later without a rewrite.

## Research before coding — do this first, do not write code yet

Before proposing an architecture, research and explain:

1. How Airbnb calendar export/import via iCal actually works, including known refresh intervals and their limitations.
2. How Booking.com calendar sync via iCal actually works (as distinct from Booking.com's Connectivity API, which is for official channel-manager partners), including known refresh intervals and limitations.
3. Exactly where synchronization delay comes from — break it down by: our application's own polling frequency, Airbnb's import/refresh behavior, Booking.com's import/refresh behavior, iCal protocol limitations, caching (ours or theirs), and anything else.
4. Whether a central sync server can meaningfully reduce double-booking risk even though it cannot force Airbnb or Booking.com to fetch our feed faster than their own refresh cycle.
5. Whether there is any legitimate way to get closer to real-time for a personal (non-channel-manager) property — e.g., webhook-based options, official partner APIs I could realistically apply for, or anything else — versus what strictly requires becoming an official Connectivity Partner.
6. Confirm constraints I require: no browser automation, no scraping, no reverse-engineered private APIs, no credential harvesting, nothing that violates Airbnb's or Booking.com's terms of service. Only official iCal export/import mechanisms and, if relevant, officially documented APIs.

Answer this explicitly and technically honestly (not aspirationally):

**"Can my own server actually make Airbnb and Booking.com update each other faster than their native iCal synchronization?"**
- A) What my server controls
- B) What Airbnb controls
- C) What Booking.com controls
- D) What iCal as a protocol controls/limits
- E) What cannot be controlled at all
- F) What architecture gives the smallest realistic synchronization window
- G) Whether there's a fundamentally better approach than pure iCal for a personal, non-channel-manager property

## Core concept

```
Airbnb iCal (7 listing feeds: 5 rooms + Entire Lodge + 2BR Suite)
      ↓
Central Sync Engine  →  resolves each listing's events to room(s)
      ↓
Unified Room-Level Availability Database
      ↓
Generated outbound iCal feeds, one per Airbnb listing

Booking.com iCal (5 room-type feeds)
      ↓
Central Sync Engine  →  resolves each feed to its one room
      ↓
Unified Room-Level Availability Database
      ↓
Generated outbound iCal feeds, one per Booking.com room-type
```

The system maintains canonical **per-room, per-date** availability. It continuously fetches all 12 source calendars (7 Airbnb + 5 Booking.com), detects changes, normalizes reservations to rooms, merges into canonical state, and exposes generated iCal feeds back to both platforms.

## Main objective

If a reservation appears on any source listing feed:
1. Detect it as quickly as technically feasible given platform refresh limits.
2. Resolve which room(s) it covers.
3. Store it in the central database with full provenance (source listing, source UID).
4. Mark the correct room(s)/dates as unavailable in canonical availability.
5. Regenerate every outbound feed (on both platforms) that covers any affected room.
6. Make updated feeds immediately available for the platforms to pull.
7. The same logic applies symmetrically in both directions (Airbnb→Booking.com and Booking.com→Airbnb), and across combined listings (e.g., a Booking.com booking on Room 3 must also update Airbnb's "Entire Lodge" and "2BR Suite" feeds if Room 3 is part of their coverage).

## MVP requirements

### 1. Dashboard
Per-room and per-listing status:
- Room name / listing name
- Which platform(s) and which listing(s) expose this room
- Connection status per source feed
- Last successful fetch per source feed
- Last change detected per source feed
- Sync health (overall + per room)
- Errors/warnings
- Next scheduled fetch
- Current synchronization latency estimate

### 2. Calendar connections (settings page)
For each room: room name, its Booking.com iCal URL (1 per room).
For each Airbnb listing: listing name, its iCal URL, and which room(s) it maps to (single room for #1–#5, all 5 rooms for Entire Lodge, the specific 2 rooms for 2BR Suite).
Also: timezone, optional minimum stay, buffer/preparation days, custom manual blocks.
URLs must be stored securely — never exposed to frontend JS, never logged, encrypted at rest if practical.

### 3. iCal ingestion engine
Periodically fetch all 12 source feeds independently. Configurable interval (MVP default: every 1–5 minutes). Clearly distinguish in all UI/docs between "our system checks every N minutes" vs. "the platform refreshes what it imported from us every ~X hours" — never claim true real-time unless actually guaranteed by the platform. Use HTTP timeouts, retries with exponential backoff, ETag/Last-Modified where supported, structured logging, response validation.

### 4. iCal parser
Extract UID, DTSTART, DTEND, STATUS, SUMMARY, DESCRIPTION, CREATED, LAST-MODIFIED. Normalize all dates/times to a single timezone. UID is the primary identifier — never rely solely on SUMMARY text. Use an existing, well-maintained iCal parsing library rather than a hand-rolled parser.

### 5. Unified reservation model (room-aware)
```
Room:
  id, name, description

ListingMapping:
  id, room_ids[] (one or more), platform (AIRBNB | BOOKING), listing_name, ical_import_url (their feed we read), outbound_token (for the feed we generate)

Reservation:
  id, room_id, source_listing_id, external_uid, start_date, end_date,
  status (CONFIRMED | BLOCKED | CANCELLED | UNKNOWN), summary,
  created_at, updated_at, last_seen_at

Source: AIRBNB | BOOKING | MANUAL
```
A reservation from a combined listing (Entire Lodge, 2BR Suite) should generate/affect multiple Room-level records while preserving that they came from a single source event (shared provenance/group id).

### 6. Conflict detection
Detect overlapping reservations on the SAME room from different sources. Never silently overwrite — preserve both, flag as ⚠️ CONFLICT, surface on a conflict screen, log the event.

### 7. Canonical availability
Per room, per date: BLOCKED if any source (Airbnb listing covering that room, Booking.com listing for that room, or manual block) says so; otherwise AVAILABLE. This is the single source of truth for all outbound feeds.

### 8–9. Generated outbound iCal feeds
One secure endpoint per listing (not per property): `/ical/airbnb/{listing-token}.ics` (7 of these) and `/ical/booking/{listing-token}.ics` (5 of these). High-entropy tokens, no internal DB info exposed, valid RFC 5545 output, generated fresh from canonical per-room availability (unioned across the listing's mapped rooms) — never a blind copy of source events.

### 10. Loop prevention
A booking that round-trips (Booking.com → our system → Airbnb feed → Airbnb re-exports → our system sees it again) must be recognized as the same underlying blocked period via a provenance/fingerprint system (source, original UID, normalized room+date-range hash) — not duplicated.

### 11. Change detection
Detect NEW / CANCELLED / MODIFIED reservations and NEW / REMOVED blocked periods per room, comparing against previously seen state — never duplicate on a date-range shift.

### 12. Sync priority / conflict resolution
1. Confirmed reservation, 2. Manual block, 3. Imported blocked period, 4. Unknown event. On conflict: preserve both records, flag, log, show in dashboard — never auto-delete.

### 13. Sync logs
Timestamped, per-fetch, human-readable log of: fetch attempts, changes found, room-level reservation updates, canonical availability updates, feed regenerations, sync completion. Browsable in the UI.

### 14. Manual controls
Per-room and global: Sync This Room Now, Sync All Now, Refresh, Block Dates, Unblock Dates, View Raw iCal (per source feed).

### 15. Notifications (MVP: UI/log-based, architected for Telegram/email later)
Notify on: sync failure, invalid feed, unreachable source, conflict/double-booking detected, reservation added/cancelled, no successful sync for X minutes.

### 16. Security
No iCal URLs in frontend JS or logs. Encrypt sensitive values at rest where practical. Environment variables/secrets for config. High-entropy tokens on outbound feed URLs. Authenticated dashboard. URL validation and SSRF protection on all outbound fetches (restrict to http/https, block internal/private IP ranges, enforce timeouts).

### 17. Tech stack (open to your recommendation, but my default preference)
Frontend: Next.js, TypeScript, Tailwind CSS.
Backend: Next.js API routes or a small Node.js service.
Database: PostgreSQL + Prisma.
iCal: an existing, well-maintained parsing/generation library — do not hand-roll RFC 5545.
Scheduling: cron/node-cron for MVP, architected so it can move to a real background worker/queue later.
Deployment: Docker, easy local dev, later deployable to a VPS.
If you think a different stack is clearly better for this room-mapping complexity, tell me why before we commit.

### 18. Local development
`npm install` / `npm run dev` must work locally. Provide `.env.example` with placeholders only (DATABASE_URL, ENCRYPTION_KEY, CRON_SECRET, APP_URL, etc. — actual per-room/listing iCal URLs live in the database via the settings UI, not in env vars, since there are 12 of them). No real credentials in the repo.

### 19. Database schema
Design for: Room, ListingMapping (Airbnb/Booking listing → room(s)), Reservation, AvailabilityBlock, SyncRun, SyncEvent, Conflict. Index on room_id, source, external_uid, start_date, end_date, status, created_at.

### 20. API design
Room- and listing-aware endpoints, e.g.:
`GET/POST /api/rooms`, `GET /api/rooms/:id/availability`,
`GET/POST /api/listings`, `POST /api/listings/:id/sync`,
`GET /api/conflicts`, `GET /api/logs`,
`GET /ical/airbnb/:token.ics`, `GET /ical/booking/:token.ics`.

### 21. Calendar UI
Monthly view, filterable/switchable by room, showing source (Airbnb / Booking.com / Manual) with distinct visual indicators, and — since combined listings span multiple rooms — a way to see "this Entire Lodge booking blocks rooms 1–5" clearly. Clicking an event shows source, dates, UID, status, timestamps, sync history.

### 22. Future expansion (design for, don't build now)
Multiple properties, VRBO, Google Calendar, direct booking site, Telegram notifications, mobile UI, automatic conflict resolution, occupancy/revenue analytics, channel-manager-level direct API integrations.

### 23. Testing
Cover: parsing both platforms' iCal (including combined-listing feeds), new/cancelled/modified reservations, overlapping reservations on the same room, duplicate UID, the same underlying booking appearing via a combined listing AND an individual listing, timezone handling, all-day events, DTEND edge cases, malformed iCal, unreachable source, retry behavior, generated .ics RFC validity, and sync-loop prevention. Use mock .ics fixtures for both platforms, including at least one fixture representing an Entire Lodge / 2BR Suite booking.

## Coding rules
Simple architecture. Strict TypeScript. Readable, maintainable code. Minimal dependencies. Explain non-obvious architectural decisions as you make them. Never hardcode credentials. No private APIs or scraping. Error handling on every network call. Log every sync event. Idempotent sync. Prevent infinite loops. Tests before declaring the sync engine done. Never claim "real-time" unless technically guaranteed. If a platform limitation makes something impossible, say so explicitly and propose the best real alternative.

## Development process — work in phases, do not skip ahead

**Phase 1 — Research & architecture** (we are here). Deliver: feasibility analysis, exact Airbnb iCal limitations, exact Booking.com iCal limitations, recommended room-aware architecture, data flow diagram, database schema proposal, sync algorithm, conflict-resolution strategy, security considerations, recommended tech stack (or alternative with justification), expected synchronization latency (realistic numbers/ranges), what can realistically be improved vs. native iCal sync, what cannot be improved without official Connectivity Partner access, and a step-by-step implementation plan for the remaining phases. **Do not write application code in this phase.**

Phase 2 — Project setup (Next.js, TypeScript, Tailwind, Prisma, Postgres, env config, project structure).
Phase 3 — iCal ingestion (fetchers for all 12 source feeds, parser, room-resolution logic, sync engine).
Phase 4 — Canonical availability (per-room engine, conflict detection, reservation management).
Phase 5 — Outbound feeds (per-listing .ics generation, secure tokens, loop prevention).
Phase 6 — Dashboard (calendar UI, sync status, logs, conflicts, manual controls).
Phase 7 — Testing (automated tests, simulate both directions of sync end-to-end, including combined-listing scenarios).
Phase 8 — Deployment (Docker, local + VPS instructions).

## First task

Start ONLY with Phase 1. Do not write application code yet. Give me all 14 Phase 1 deliverables listed above, addressed explicitly to my actual 7-Airbnb-listing / 5-Booking.com-listing / 5-room structure — not a generic single-property model. After I approve the architecture, we move to Phase 2.
