import type { PrismaClient } from "@prisma/client";
import { DateTime } from "luxon";
import { isoFromDb, toDbDate } from "@/lib/dates";
import { LEAD_TIME_BUCKETS, LEAD_TIME_MIN_COVERAGE } from "./config";
import type { LeadTimeAnalytics } from "./types";

/**
 * Booking lead-time distribution — days between a reservation being created and
 * its check-in date.
 *
 * The AUDIT records that iCal does not reliably carry a creation date:
 * `Reservation.icalCreatedAt` is populated from the feed's `CREATED:` line,
 * which Airbnb emits but Booking.com does not. `firstSeenAt` is when WE first
 * observed the row and is contaminated by the initial bulk import, so it is NOT
 * used as a fallback. If real creation timestamps cover fewer than
 * `LEAD_TIME_MIN_COVERAGE` of the counted reservations, this metric reports
 * `available: false` with a reason rather than publishing a skewed histogram.
 */
export async function computeLeadTime(
  prisma: PrismaClient,
  opts: { now?: Date } = {},
): Promise<LeadTimeAnalytics> {
  const now = opts.now ?? new Date();
  const cfg = await prisma.propertyConfig.findFirst();
  const timezone = cfg?.timezone ?? "Asia/Tbilisi";
  const today = DateTime.fromJSDate(now, { zone: "utc" }).setZone(timezone).toISODate() ?? isoFromDb(now);

  const upcoming = await prisma.reservation.findMany({
    where: {
      source: { in: ["AIRBNB", "BOOKING"] },
      status: "CONFIRMED",
      cancelledAt: null,
      isEchoSuppressed: false,
      startDate: { gte: toDbDate(today) },
    },
    select: { startDate: true, icalCreatedAt: true },
  });

  if (upcoming.length === 0) {
    return { available: false, reason: "no upcoming guest reservations to measure" };
  }

  const withCreated = upcoming.filter((r) => r.icalCreatedAt != null);
  const coverage = withCreated.length / upcoming.length;

  if (coverage < LEAD_TIME_MIN_COVERAGE) {
    return {
      available: false,
      reason: `reservation creation dates are missing from too many feeds (Booking.com does not export CREATED) — coverage ${Math.round(
        coverage * 100,
      )}%`,
      coverage,
      sampleSize: withCreated.length,
    };
  }

  const leadDays = withCreated
    .map((r) => {
      const created = DateTime.fromJSDate(r.icalCreatedAt!, { zone: "utc" }).setZone(timezone).startOf("day");
      const checkIn = DateTime.fromJSDate(r.startDate, { zone: "utc" }).startOf("day");
      return Math.max(0, Math.round(checkIn.diff(created, "days").days));
    })
    .sort((a, b) => a - b);

  const buckets = LEAD_TIME_BUCKETS.map((b, i) => {
    const lo = i === 0 ? -Infinity : LEAD_TIME_BUCKETS[i - 1]!.maxDays;
    return { label: b.label, count: leadDays.filter((d) => d > lo && d <= b.maxDays).length };
  });

  const median =
    leadDays.length === 0
      ? null
      : leadDays.length % 2 === 1
        ? leadDays[(leadDays.length - 1) / 2]!
        : Math.round((leadDays[leadDays.length / 2 - 1]! + leadDays[leadDays.length / 2]!) / 2);

  return { available: true, coverage, sampleSize: leadDays.length, medianDays: median, buckets };
}
