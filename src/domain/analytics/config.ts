/**
 * Tunable constants for the historical-snapshot + analytics layer (Phase 1).
 * Kept in one place so nothing downstream carries a magic number.
 */

/**
 * Forward window, in days, captured by each daily snapshot.
 * 120 days ≈ a full quarter of booking lead time. It comfortably covers the
 * 30 / 60 / 90-day occupancy rollups with headroom, while 120 × 5 rooms = 600
 * rows/day keeps a year of history around 220k rows — trivial for Postgres.
 * Airbnb/Booking iCal exports run much longer, but real occupancy signal past
 * ~4 months for this property is too sparse to be worth storing daily.
 */
export const SNAPSHOT_WINDOW_DAYS = 120;

/**
 * Hour of day, in Asia/Tbilisi, at which the daily snapshot is captured.
 * 03:00 local: safely past midnight so "today" is unambiguous and the previous
 * day is fully closed; a low-traffic hour; and it wakes the scale-to-zero Fly
 * machine the same way the sync cron does. Asia/Tbilisi is UTC+4 with no DST,
 * so this is 23:00 UTC year-round → GitHub Actions cron `0 23 * * *`.
 */
export const SNAPSHOT_CAPTURE_HOUR_TBILISI = 3;

/** The occupancy rollup windows surfaced on the dashboard. */
export const OCCUPANCY_WINDOWS_DAYS = [30, 60, 90] as const;

/** The booking-pace trailing windows (each also compared to its prior equal period). */
export const PACE_WINDOWS_DAYS = [7, 14, 30] as const;

/**
 * Minimum number of distinct successful snapshot days before booking pace will
 * report anything at all. Below this the module returns `insufficientHistory`
 * rather than a fabricated figure — the shortest pace window (trailing 7d) needs
 * a current snapshot plus at least one earlier one to diff against.
 */
export const MIN_HISTORY_DAYS_FOR_PACE = 2;

/**
 * A pace window of W days can report its "trailing" figure once a snapshot at
 * least W days old exists, and its "vs prior period" comparison once one at
 * least 2·W days old exists. This helper is the single source of that rule.
 */
export function paceHistoryNeeds(windowDays: number): { trailing: number; comparison: number } {
  return { trailing: windowDays, comparison: windowDays * 2 };
}

/**
 * Fraction of counted upcoming guest reservations that must carry a real
 * creation timestamp (`Reservation.icalCreatedAt`, from the feed's `CREATED:`
 * line) before the lead-time distribution is published. Below this the histogram
 * would be dominated by whichever platform happens to export `CREATED`
 * (Airbnb does, Booking.com does not), so the module reports "unavailable"
 * instead of a skewed shape. `firstSeenAt` is deliberately NOT used as a
 * fallback here — it is an observation time, contaminated by the initial bulk
 * import — so lead time genuinely degrades to unavailable.
 */
export const LEAD_TIME_MIN_COVERAGE = 0.6;

/** Lead-time histogram buckets, in days between reservation creation and check-in. */
export const LEAD_TIME_BUCKETS: { label: string; maxDays: number }[] = [
  { label: "0–7d", maxDays: 7 },
  { label: "8–14d", maxDays: 14 },
  { label: "15–30d", maxDays: 30 },
  { label: "31–60d", maxDays: 60 },
  { label: "61–90d", maxDays: 90 },
  { label: "90d+", maxDays: Infinity },
];

/**
 * The daily job should run every ~24h. If the newest snapshot's capture is older
 * than this, the analytics data is considered stale (a day was missed).
 */
export const SNAPSHOT_STALE_HOURS = 26;

/**
 * How recent a listing's last successful feed fetch must be for that platform to
 * count as "covered" at snapshot time, and for a room's snapshot rows to be
 * HIGH confidence. Matches the 6h staleness cutoff used elsewhere in the app.
 */
export const FEED_FRESH_HOURS = 6;
