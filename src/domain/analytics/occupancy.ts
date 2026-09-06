import type { PrismaClient, SnapshotState } from "@prisma/client";
import { DateTime } from "luxon";
import { isoFromDb, shiftIso, toDbDate } from "@/lib/dates";
import { buildInventory } from "@/domain/inventory";
import { OCCUPANCY_WINDOWS_DAYS } from "./config";
import type { OccupancyAnalytics, OccupancyBucket, OccupancyWindow } from "./types";

interface DayRow {
  stayDate: string;
  state: SnapshotState;
}

const isWeekend = (iso: string): boolean => {
  const wd = DateTime.fromISO(iso, { zone: "utc" }).weekday; // 1=Mon .. 7=Sun
  return wd === 6 || wd === 7;
};

function emptyBucket(): { occupied: number; available: number; blocked: number; total: number } {
  return { occupied: 0, available: 0, blocked: 0, total: 0 };
}

function tally(rows: DayRow[], predicate: (iso: string) => boolean): OccupancyBucket {
  const b = emptyBucket();
  for (const r of rows) {
    if (!predicate(r.stayDate)) continue;
    b.total += 1;
    if (r.state === "OCCUPIED") b.occupied += 1;
    else if (r.state === "BLOCKED") b.blocked += 1;
    else b.available += 1;
  }
  const pct = (n: number) => (b.total > 0 ? Math.round((n / b.total) * 100) : 0);
  return {
    roomNights: b.total,
    occupied: b.occupied,
    available: b.available,
    blocked: b.blocked,
    occupancyPct: pct(b.occupied),
    unavailablePct: pct(b.occupied + b.blocked),
  };
}

/**
 * Occupancy for the next 30 / 60 / 90 days, overall and split weekday vs weekend.
 * Reads the latest daily snapshot when one exists (at most ~24h stale, cheap);
 * falls back to a live `buildInventory` before the first snapshot is captured.
 * All figures are ROOM-NIGHTS. `occupancyPct` = occupied / total.
 *
 * PRICING (later phase): this is unweighted. ADR / RevPAR need per-night rates
 * (manual admin entry, a later phase) — not modelled here.
 */
export async function computeOccupancy(
  prisma: PrismaClient,
  opts: { now?: Date } = {},
): Promise<OccupancyAnalytics> {
  const now = opts.now ?? new Date();
  const cfg = await prisma.propertyConfig.findFirst();
  const timezone = cfg?.timezone ?? "Asia/Tbilisi";
  const today = DateTime.fromJSDate(now, { zone: "utc" }).setZone(timezone).toISODate() ?? isoFromDb(now);
  const maxWindow = Math.max(...OCCUPANCY_WINDOWS_DAYS);
  const horizonEnd = shiftIso(today, maxWindow);

  const latestRun = await prisma.snapshotRun.findFirst({
    where: { status: "SUCCESS" },
    orderBy: { captureDate: "desc" },
  });

  let rows: DayRow[];
  let source: "snapshot" | "live";
  let asOfDate: string;

  if (latestRun) {
    source = "snapshot";
    asOfDate = isoFromDb(latestRun.captureDate);
    const snap = await prisma.availabilitySnapshot.findMany({
      where: {
        captureDate: latestRun.captureDate,
        stayDate: { gte: toDbDate(today), lt: toDbDate(horizonEnd) },
      },
      select: { stayDate: true, state: true },
    });
    rows = snap.map((r) => ({ stayDate: isoFromDb(r.stayDate), state: r.state }));
  } else {
    source = "live";
    asOfDate = today;
    const inv = await buildInventory(prisma, { from: today, to: horizonEnd });
    rows = inv.days.flatMap((d) =>
      d.rooms.map((room) => ({
        stayDate: d.date,
        state: (room.occupiedBy === null
          ? "AVAILABLE"
          : room.occupiedBy.countsAsUnavailable
            ? "OCCUPIED"
            : "BLOCKED") as SnapshotState,
      })),
    );
  }

  const windows: OccupancyWindow[] = OCCUPANCY_WINDOWS_DAYS.map((windowDays) => {
    const toDate = shiftIso(today, windowDays);
    const inWindow = rows.filter((r) => r.stayDate >= today && r.stayDate < toDate);
    return {
      windowDays,
      fromDate: today,
      toDate,
      all: tally(inWindow, () => true),
      weekday: tally(inWindow, (iso) => !isWeekend(iso)),
      weekend: tally(inWindow, isWeekend),
    };
  });

  return { source, asOfDate, today, timezone, windows };
}
