# `src/domain` — framework-free core

Pure TypeScript. **No imports from `next`, `react`, or route/handler code.**
Everything here is unit-testable with Vitest without a running server.

| Phase | Module | Responsibility | Status |
|---|---|---|---|
| 3 | `src/lib/net/ssrf.ts` | URL + resolved-IP allow/deny, re-checked per redirect hop | ✅ |
| 3 | `src/lib/net/fetchIcal.ts` | conditional GET, manual redirects, timeout | ✅ |
| 3 | `ical/parse.ts` | `node-ical` adapter → `SourceEvent[]` (tz, DTEND-exclusive, status) | ✅ |
| 3 | `ical/status.ts` | SUMMARY/STATUS → status; reservation-vs-block heuristic | ✅ |
| 3 | `resolve/ids.ts` | `sourceEventGroupId`, `reservationFingerprint` | ✅ |
| 3 | `resolve/pool.ts` | 2BR Suite least-contended allocation; `shouldReallocate` predicate | ✅ |
| 3 | `reconcile/diff.ts` | NEW / MODIFIED / CANCELLED vs stored rows; truncated-feed guard | ✅ |
| 3 | `ingest/runFeedSync.ts` | one feed end-to-end; fingerprint bookkeeping (echo suppression) | ✅ |
| 3 | `ingest/runSyncPass.ts` | due-feed selection, advisory lock, concurrency, `SyncRun` | ✅ |
| 4 | `canonical/compute.ts` | fold reservations + manual blocks + open-conflict ranges → blocked days (priority reason, buffer days) | ✅ |
| 4 | `canonical/finalize.ts` | orchestrates pool self-heal → conflict detection → `AvailabilityBlock` upsert/delete; standalone-callable | ✅ |
| 4 | `canonical/ranges.ts` | coalesce blocked days into ranges (API response shape) | ✅ |
| 4 | `conflict/detect.ts` | pure pairwise overlap detection across sources | ✅ |
| 4 | `resolve/reallocate.ts` | move PROVISIONAL pool allocations on strictly-lower contention | ✅ |
| 4 | `resolve/contention.ts` | roomId → overlapping-active-reservation count (shared by ingest + reallocate) | ✅ |
| 5 | `outbound/generate.ts` | canonical → RFC 5545 `.ics` per listing; `coalesceDates`; generic + deterministic | ✅ |
| 5 | `outbound/regenerate.ts` | persist `GeneratedFeed`; sync `FeedFingerprint.emittedToListingIds` | ✅ |
| 5 | `reconcile/diff.ts` `protect` | suppressed-echo UIDs/ranges are never read as cancellations | ✅ |
| 5 | `runFeedSync` echo pre-filter | drop our-namespace / emitted-range block events before resolution | ✅ |
| 5 | `outbound/generate.ts` POOL branch | 2BR Suite outbound also blocks on room-contention alone (< `poolUnitsPerBooking` pool rooms free), not just its own bookings | ✅ |
| 6 | `inventory.ts` | per-day sellable-room count (`AvailabilityBlock` reason `RESERVATION` only) + per-room occupancy breakdown for the property inventory view | ✅ |

The web app (`src/app`) and worker (`src/worker`) are thin shells that call into here.
