import type { PrismaClient } from "@prisma/client";
import { isoFromDb } from "@/lib/dates";
import { SNAPSHOT_STALE_HOURS } from "./config";
import type { DataQualityStatus } from "./types";

/**
 * Freshness / data-quality view over the snapshot job's own run history, so a
 * degraded or stale analytics layer can be detected and surfaced.
 */
export async function computeDataQuality(
  prisma: PrismaClient,
  opts: { now?: Date } = {},
): Promise<DataQualityStatus> {
  const now = opts.now ?? new Date();

  const [latest, recent, successCount] = await Promise.all([
    prisma.snapshotRun.findFirst({ orderBy: { startedAt: "desc" } }),
    prisma.snapshotRun.findMany({ orderBy: { captureDate: "desc" }, take: 7 }),
    prisma.snapshotRun.count({ where: { status: "SUCCESS" } }),
  ]);

  if (!latest) {
    return {
      ok: false,
      hasAnySnapshot: false,
      lastRunAtIso: null,
      lastCaptureDate: null,
      lastStatus: null,
      ageHours: null,
      stale: true,
      historyDays: 0,
      coverage: { airbnb: false, booking: false },
      recentRuns: [],
    };
  }

  const anchor = latest.finishedAt ?? latest.startedAt;
  const ageHours = Math.max(0, (now.getTime() - anchor.getTime()) / 3_600_000);
  const stale = ageHours > SNAPSHOT_STALE_HOURS;
  const lastSuccess = recent.find((r) => r.status === "SUCCESS") ?? null;

  return {
    ok: latest.status === "SUCCESS" && !stale,
    hasAnySnapshot: true,
    lastRunAtIso: anchor.toISOString(),
    lastCaptureDate: isoFromDb(latest.captureDate),
    lastStatus: latest.status,
    ageHours: Math.round(ageHours * 10) / 10,
    stale,
    historyDays: successCount,
    coverage: {
      airbnb: lastSuccess?.airbnbCoverage ?? false,
      booking: lastSuccess?.bookingCoverage ?? false,
    },
    recentRuns: recent.map((r) => ({
      captureDate: isoFromDb(r.captureDate),
      status: r.status,
      roomNightsWritten: r.roomNightsWritten,
      startedAtIso: r.startedAt.toISOString(),
      airbnb: r.airbnbCoverage,
      booking: r.bookingCoverage,
    })),
  };
}
