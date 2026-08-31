import { createHash } from "node:crypto";
import icalGenerator from "ical-generator";
import type { PrismaClient } from "@prisma/client";
import { isoFromDb, shiftIso, toDbDate, todayIso } from "@/lib/dates";

export interface FeedRange {
  start: string; // YYYY-MM-DD inclusive
  end: string; // YYYY-MM-DD exclusive
}

export interface GeneratedListingFeed {
  listingId: string;
  body: string;
  ranges: FeedRange[];
  etag: string;
  /** the physical rooms this listing's blocks should be attributed to, for echo suppression */
  coverageRoomIds: string[];
}

const HORIZON_DAYS = 24 * 31;
// Fixed DTSTAMP -> byte-for-byte stable output for a given set of ranges.
const FIXED_STAMP = new Date(0);

/** Merge a sorted, de-duplicated list of ISO dates into [start, end) ranges. */
export function coalesceDates(dates: string[]): FeedRange[] {
  const sorted = [...new Set(dates)].sort();
  const out: FeedRange[] = [];
  for (const d of sorted) {
    const last = out[out.length - 1];
    if (last && last.end === d) last.end = shiftIso(d, 1);
    else out.push({ start: d, end: shiftIso(d, 1) });
  }
  return out;
}

/**
 * Build one listing's outbound .ics from canonical availability.
 *  - FIXED listing: a date is blocked if ANY mapped room is blocked (union).
 *  - POOL listing (2BR Suite): blocked for the dates of its own active bookings
 *    (it is sold once); its physical rooms float and are handled by the pool
 *    allocator, so they are not unioned here.
 * Events carry a generic "Not available" summary — no room names, no provenance.
 */
export async function generateListingIcs(
  prisma: PrismaClient,
  listingId: string,
): Promise<GeneratedListingFeed> {
  const listing = await prisma.listingMapping.findUnique({
    where: { id: listingId },
    include: { listingRooms: true },
  });
  if (!listing) throw new Error(`generateListingIcs: listing ${listingId} not found`);

  const cfg = await prisma.propertyConfig.findFirst();
  const timezone = cfg?.timezone ?? "Asia/Tbilisi";
  const windowStart = shiftIso(todayIso(timezone), -1);
  const windowEnd = shiftIso(todayIso(timezone), HORIZON_DAYS);

  const roomIds = listing.listingRooms.map((lr) => lr.roomId);
  let blockedDates: string[];

  if (listing.allocationMode === "POOL") {
    const allocs = await prisma.pooledAllocation.findMany({
      where: { sourceListingId: listingId, status: { not: "CANCELLED" } },
      select: { startDate: true, endDate: true },
    });
    blockedDates = allocs.flatMap((a) =>
      enumerate(isoFromDb(a.startDate), isoFromDb(a.endDate), windowStart, windowEnd),
    );
  } else {
    const blocks = await prisma.availabilityBlock.findMany({
      where: { roomId: { in: roomIds }, date: { gte: toDbDate(windowStart), lt: toDbDate(windowEnd) } },
      select: { date: true },
    });
    blockedDates = blocks.map((b) => isoFromDb(b.date));
  }

  const ranges = coalesceDates(blockedDates);
  // POOL listings don't fan out to rooms on re-ingest, so per-room fingerprints
  // aren't used for them — event-level range matching handles their echo.
  const coverageRoomIds = listing.allocationMode === "POOL" ? [] : roomIds;

  // Generic identity only — never the listing name, room names, platform, or the
  // originating reservation. A reader of the feed URL learns nothing but dates.
  const cal = icalGenerator({
    name: "Blocked dates",
    prodId: { company: "woodside-sync", product: "feed", language: "EN" },
  });
  for (const r of ranges) {
    cal.createEvent({
      id: `woodside-${listingId}-${r.start}-${r.end}@sync`,
      start: toDbDate(r.start),
      end: toDbDate(r.end),
      allDay: true,
      summary: "Not available",
      stamp: FIXED_STAMP,
    });
  }
  const body = cal.toString();
  const etag = createHash("sha256").update(body).digest("hex").slice(0, 32);

  return { listingId, body, ranges, etag, coverageRoomIds };
}

function enumerate(startIso: string, endIso: string, clampStart: string, clampEnd: string): string[] {
  const out: string[] = [];
  let d = startIso < clampStart ? clampStart : startIso;
  const stop = endIso < clampEnd ? endIso : clampEnd;
  while (d < stop) {
    out.push(d);
    d = shiftIso(d, 1);
  }
  return out;
}
