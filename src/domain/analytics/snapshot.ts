import type { Prisma, PrismaClient, SnapshotConfidence, SnapshotState, Source } from "@prisma/client";
import { DateTime } from "luxon";
import { shiftIso, toDbDate } from "@/lib/dates";
import { redactStr } from "@/lib/log";
import { buildInventory, type OccupancyCategory } from "@/domain/inventory";
import { FEED_FRESH_HOURS, SNAPSHOT_WINDOW_DAYS } from "./config";
import type { SnapshotCaptureResult } from "./types";

/** Civil date (YYYY-MM-DD) for an instant in a timezone. */
function civilDate(now: Date, timezone: string): string {
  const iso = DateTime.fromJSDate(now, { zone: "utc" }).setZone(timezone).toISODate();
  if (!iso) throw new Error(`civilDate: invalid timezone ${timezone}`);
  return iso;
}

function stateFor(occ: { countsAsUnavailable: boolean } | null): SnapshotState {
  if (!occ) return "AVAILABLE";
  return occ.countsAsUnavailable ? "OCCUPIED" : "BLOCKED";
}

type RoomFeedHealth = "healthy" | "stale" | "failing";

function confidenceFor(
  state: SnapshotState,
  category: OccupancyCategory | null,
  roomHealth: RoomFeedHealth,
): SnapshotConfidence {
  // An ambiguous imported / unknown hold is inherently low-confidence.
  if (state === "BLOCKED") return "LOW";
  // Operator-entered manual blocks don't depend on any feed.
  if (category === "MANUAL_BLOCK") return "HIGH";
  if (roomHealth === "failing") return "LOW";
  if (roomHealth === "stale") return "MEDIUM";
  return "HIGH";
}

/**
 * Capture one daily snapshot of forward availability, derived from CURRENT
 * canonical state (AvailabilityBlock, via buildInventory) — never from iCal.
 *
 * Idempotent per Asia/Tbilisi civil date: a second run for the same captureDate
 * replaces that day's rows and its SnapshotRun row rather than duplicating.
 *
 * `opts.captureDate` overrides "today" (for backfill / tests) — note a backfill
 * stamps *current* state with a past date; it cannot reconstruct the past.
 * `opts.now` pins the clock for deterministic tests.
 */
export async function captureSnapshot(
  prisma: PrismaClient,
  opts: { trigger?: "CRON" | "MANUAL" | "BACKFILL"; captureDate?: string; now?: Date } = {},
): Promise<SnapshotCaptureResult> {
  const now = opts.now ?? new Date();
  const cfg = await prisma.propertyConfig.findFirst();
  const timezone = cfg?.timezone ?? "Asia/Tbilisi";
  const captureDate = opts.captureDate ?? civilDate(now, timezone);
  const trigger = opts.trigger ?? (opts.captureDate && opts.captureDate < civilDate(now, timezone) ? "BACKFILL" : "CRON");
  const windowDays = SNAPSHOT_WINDOW_DAYS;

  const existing = await prisma.snapshotRun.findUnique({ where: { captureDate: toDbDate(captureDate) } });
  const run = existing
    ? await prisma.snapshotRun.update({
        where: { id: existing.id },
        data: { status: "RUNNING", trigger, windowDays, startedAt: now, finishedAt: null, error: null },
      })
    : await prisma.snapshotRun.create({
        data: { captureDate: toDbDate(captureDate), status: "RUNNING", trigger, windowDays, startedAt: now },
      });

  try {
    const from = captureDate;
    const to = shiftIso(captureDate, windowDays);

    // per-room covering-feed health, computed once
    const links = await prisma.listingRoom.findMany({
      include: { listing: { select: { platform: true, isActive: true, feedState: true } } },
    });
    const freshCutoff = now.getTime() - FEED_FRESH_HOURS * 3_600_000;
    const roomHealth = new Map<string, RoomFeedHealth>();
    for (const link of links) {
      const fs = link.listing.feedState;
      const failing = link.listing.isActive && !!fs && (fs.consecutiveFailures > 0 || !!fs.lastError);
      const stale = link.listing.isActive && (!fs?.lastSuccessAt || fs.lastSuccessAt.getTime() < freshCutoff);
      const prev = roomHealth.get(link.roomId);
      const next: RoomFeedHealth = failing ? "failing" : stale ? "stale" : "healthy";
      // keep the worst
      const rank = { healthy: 0, stale: 1, failing: 2 } as const;
      if (!prev || rank[next] > rank[prev]) roomHealth.set(link.roomId, next);
    }

    const inv = await buildInventory(prisma, { from, to });

    const rows: Prisma.AvailabilitySnapshotCreateManyInput[] = [];
    const stayDatesInWindow = inv.days.filter((d) => d.date >= from && d.date < to);
    const roomIdsSeen = new Set<string>();
    for (const day of stayDatesInWindow) {
      for (const room of day.rooms) {
        roomIdsSeen.add(room.roomId);
        const state = stateFor(room.occupiedBy);
        const category = (room.occupiedBy?.category as OccupancyCategory | undefined) ?? null;
        const health = roomHealth.get(room.roomId) ?? "healthy";
        rows.push({
          snapshotRunId: run.id,
          captureDate: toDbDate(captureDate),
          roomId: room.roomId,
          roomName: room.roomName,
          stayDate: toDbDate(day.date),
          state,
          occupancyCategory: category,
          sourcePlatform: (room.occupiedBy?.source as Source | null) ?? null,
          confidence: confidenceFor(state, category, health),
        });
      }
    }

    // per-platform coverage
    const listings = await prisma.listingMapping.findMany({
      where: { isActive: true },
      select: { platform: true, feedState: { select: { lastSuccessAt: true, lastError: true, consecutiveFailures: true } } },
    });
    const perPlatform = (["AIRBNB", "BOOKING"] as const).map((platform) => {
      const mine = listings.filter((l) => l.platform === platform);
      const withRecentSuccess = mine.filter(
        (l) => l.feedState?.lastSuccessAt && l.feedState.lastSuccessAt.getTime() >= freshCutoff,
      ).length;
      const everSucceeded = mine.filter((l) => l.feedState?.lastSuccessAt).length;
      const failing = mine.filter((l) => l.feedState && (l.feedState.consecutiveFailures > 0 || l.feedState.lastError)).length;
      const times = mine.map((l) => l.feedState?.lastSuccessAt?.getTime()).filter((t): t is number => typeof t === "number");
      return {
        platform,
        listings: mine.length,
        withRecentSuccess,
        everSucceeded,
        failing,
        lastSuccessAtIso: times.length ? new Date(Math.max(...times)).toISOString() : null,
      };
    });
    const airbnb = perPlatform[0]!;
    const booking = perPlatform[1]!;
    const airbnbCoverage = airbnb.everSucceeded > 0 && airbnb.failing < airbnb.listings;
    const bookingCoverage = booking.everSucceeded > 0 && booking.failing < booking.listings;

    await prisma.$transaction([
      prisma.availabilitySnapshot.deleteMany({ where: { captureDate: toDbDate(captureDate) } }),
      prisma.availabilitySnapshot.createMany({ data: rows }),
      prisma.snapshotRun.update({
        where: { id: run.id },
        data: {
          status: "SUCCESS",
          finishedAt: new Date(),
          roomNightsWritten: rows.length,
          daysWritten: stayDatesInWindow.length,
          roomsWritten: roomIdsSeen.size,
          airbnbCoverage,
          bookingCoverage,
          sourceCoverage: perPlatform as unknown as Prisma.InputJsonValue,
        },
      }),
    ]);

    return {
      ok: true,
      captureDate,
      snapshotRunId: run.id,
      trigger,
      windowDays,
      roomNightsWritten: rows.length,
      daysWritten: stayDatesInWindow.length,
      roomsWritten: roomIdsSeen.size,
      coverage: {
        airbnb: airbnbCoverage,
        booking: bookingCoverage,
        perPlatform: perPlatform.map((p) => ({
          platform: p.platform,
          listings: p.listings,
          withRecentSuccess: p.withRecentSuccess,
          failing: p.failing,
          lastSuccessAtIso: p.lastSuccessAtIso,
        })),
      },
      replacedExisting: !!existing,
    };
  } catch (err) {
    const safe = redactStr(err instanceof Error ? err.message : String(err)).slice(0, 500);
    await prisma.snapshotRun
      .update({ where: { id: run.id }, data: { status: "FAILED", finishedAt: new Date(), error: safe } })
      .catch(() => {});
    return {
      ok: false,
      captureDate,
      snapshotRunId: run.id,
      trigger,
      windowDays,
      roomNightsWritten: 0,
      daysWritten: 0,
      roomsWritten: 0,
      coverage: { airbnb: false, booking: false, perPlatform: [] },
      replacedExisting: !!existing,
      error: safe,
    };
  }
}
