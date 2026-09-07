import type { PrismaClient } from "@prisma/client";
import { DateTime } from "luxon";
import { isoFromDb } from "@/lib/dates";
import { computeOccupancy } from "@/domain/analytics/occupancy";
import { computeBookingPace } from "@/domain/analytics/pace";
import { computeDataQuality } from "@/domain/analytics/quality";
import { DEFERRED_DETECTORS } from "@/domain/revenue/config";
import { formatMoney } from "@/domain/revenue/money";

export interface BriefContextRecommendation {
  id: string;
  kind: string;
  detector: string;
  roomName: string | null;
  dateLabel: string; // "14–16 Sep"
  stayDateStart: string;
  stayDateEnd: string;
  currentPrice: string; // "$95" | "not set"
  recommendedRange: string; // "$84–$90" | "Estimate unavailable"
  confidence: string;
  confidenceScore: number;
  reasons: string[];
}

export interface BriefContext {
  date: string;
  timezone: string;
  outboundSyncPaused: boolean;
  syncHealth: { status: "healthy" | "degraded" | "error"; okFeeds: number; totalFeeds: number };
  occupancy: {
    d30: { pct: number; roomNights: number };
    d60: { pct: number; roomNights: number };
    d90: { pct: number; roomNights: number };
    source: "snapshot" | "live";
  };
  pace: {
    insufficientHistory: boolean;
    historyDays: number;
    net7: number | null;
    net14: number | null;
    net30: number | null;
  };
  dataQuality: {
    stale: boolean;
    lastCaptureDate: string | null;
    historyDays: number;
    coverageAirbnb: boolean;
    coverageBooking: boolean;
  };
  openRecommendationCount: number;
  topRecommendations: BriefContextRecommendation[];
  deferred: { detector: string; reason: string }[];
}

const STALE_MS = 6 * 60 * 60 * 1000;

const dateLabel = (startIso: string, endIso: string): string => {
  const s = DateTime.fromISO(startIso, { zone: "utc" });
  const eLast = DateTime.fromISO(endIso, { zone: "utc" }).minus({ days: 1 });
  if (s.hasSame(eLast, "day")) return s.toFormat("d LLL");
  if (s.hasSame(eLast, "month")) return `${s.toFormat("d")}–${eLast.toFormat("d LLL")}`;
  return `${s.toFormat("d LLL")} – ${eLast.toFormat("d LLL")}`;
};

/**
 * Strictly-structured evidence for the AI Daily Brief. Contains ONLY real,
 * already-computed data — nothing derived here that isn't traceable back to the
 * analytics modules or the persisted recommendations.
 */
export async function buildBriefContext(
  prisma: PrismaClient,
  opts: { now?: Date; topN?: number } = {},
): Promise<BriefContext> {
  const now = opts.now ?? new Date();
  const topN = opts.topN ?? 3;
  const cfg = await prisma.propertyConfig.findFirst();
  const timezone = cfg?.timezone ?? "Asia/Tbilisi";
  const currency = cfg?.currency ?? "USD";
  const date = DateTime.fromJSDate(now, { zone: "utc" }).setZone(timezone).toISODate() ?? isoFromDb(now);

  const [occupancy, pace, quality, feeds, openRecs, openCount] = await Promise.all([
    computeOccupancy(prisma, { now }),
    computeBookingPace(prisma),
    computeDataQuality(prisma, { now }),
    prisma.feedState.findMany({ select: { consecutiveFailures: true, lastError: true, lastSuccessAt: true } }),
    prisma.recommendation.findMany({
      where: { status: "PENDING", expiresAt: { gt: now } },
      orderBy: [{ confidenceScore: "desc" }, { stayDateStart: "asc" }],
      take: topN,
    }),
    prisma.recommendation.count({ where: { status: "PENDING", expiresAt: { gt: now } } }),
  ]);

  const failing = feeds.filter((f) => f.consecutiveFailures > 0 || f.lastError).length;
  const stale = feeds.filter(
    (f) => f.consecutiveFailures === 0 && !f.lastError && (!f.lastSuccessAt || now.getTime() - f.lastSuccessAt.getTime() > STALE_MS),
  ).length;
  const okFeeds = feeds.filter((f) => f.consecutiveFailures === 0 && !f.lastError && f.lastSuccessAt).length;
  const syncStatus: "healthy" | "degraded" | "error" = failing > 0 ? "error" : stale > 0 ? "degraded" : "healthy";

  const win = (d: number) => occupancy.windows.find((w) => w.windowDays === d);
  const paceNet = (d: number) => {
    const w = pace.windows.find((x) => x.windowDays === d);
    return w?.status === "ok" ? (w.trailing?.net ?? null) : null;
  };

  const rangeStr = (min: number | null, max: number | null): string =>
    min != null && max != null ? `${formatMoney(min, currency)}–${formatMoney(max, currency)}` : "Estimate unavailable";

  return {
    date,
    timezone,
    outboundSyncPaused: !(cfg?.outboundSyncEnabled ?? false),
    syncHealth: { status: syncStatus, okFeeds, totalFeeds: feeds.length },
    occupancy: {
      d30: { pct: win(30)?.all.occupancyPct ?? 0, roomNights: win(30)?.all.roomNights ?? 0 },
      d60: { pct: win(60)?.all.occupancyPct ?? 0, roomNights: win(60)?.all.roomNights ?? 0 },
      d90: { pct: win(90)?.all.occupancyPct ?? 0, roomNights: win(90)?.all.roomNights ?? 0 },
      source: occupancy.source,
    },
    pace: {
      insufficientHistory: pace.insufficientHistory,
      historyDays: pace.historyDays,
      net7: paceNet(7),
      net14: paceNet(14),
      net30: paceNet(30),
    },
    dataQuality: {
      stale: quality.stale,
      lastCaptureDate: quality.lastCaptureDate,
      historyDays: quality.historyDays,
      coverageAirbnb: quality.coverage.airbnb,
      coverageBooking: quality.coverage.booking,
    },
    openRecommendationCount: openCount,
    topRecommendations: openRecs.map((r) => ({
      id: r.id,
      kind: r.kind,
      detector: r.detector,
      roomName: r.roomName,
      dateLabel: dateLabel(isoFromDb(r.stayDateStart), isoFromDb(r.stayDateEnd)),
      stayDateStart: isoFromDb(r.stayDateStart),
      stayDateEnd: isoFromDb(r.stayDateEnd),
      currentPrice: r.currentAmountMinor != null ? formatMoney(r.currentAmountMinor, currency) : "not set",
      recommendedRange: rangeStr(r.recommendedMinMinor, r.recommendedMaxMinor),
      confidence: r.confidence,
      confidenceScore: r.confidenceScore,
      reasons: r.reasons,
    })),
    deferred: DEFERRED_DETECTORS,
  };
}
