import type { PrismaClient } from "@prisma/client";
import { DateTime } from "luxon";
import { eachDayIso, isoFromDb, shiftIso, toDbDate } from "@/lib/dates";
import { buildInventory } from "@/domain/inventory";
import { DEFERRED_DETECTORS, HEATMAP_DAYS, OVERVIEW_RECOMMENDATION_LIMIT } from "./config";
import { formatMoney } from "./money";
import { loadPriceRows, resolveRoomPrice } from "./price";
import type { SnapshotState } from "./types";

export type HeatCell = "raise" | "reduce" | "review" | "hold" | "insufficient";

export interface HeatmapRoomCell {
  roomId: string;
  roomName: string;
  state: SnapshotState;
  priceMinor: number | null;
  recommendation: {
    id: string;
    kind: string;
    recommendedMinMinor: number | null;
    recommendedMaxMinor: number | null;
    confidence: string;
    reasons: string[];
  } | null;
}
export interface HeatmapDay {
  date: string;
  isWeekend: boolean;
  cell: HeatCell;
  rooms: HeatmapRoomCell[];
}

export interface RevenueOverviewRecommendation {
  id: string;
  detector: string;
  kind: string;
  status: string;
  roomName: string | null;
  stayDateStart: string;
  stayDateEnd: string;
  currentLabel: string; // "$95" or "not set"
  recommendedLabel: string; // "$84–$90" or "Estimate unavailable — …"
  confidence: string;
  confidenceScore: number;
  reasons: string[];
  impactLabel: string | null;
  impactDisclaimer: string;
  generatedAtIso: string;
  expiresAtIso: string;
}

export interface RevenueOverview {
  currency: string;
  today: string;
  outboundSyncPaused: boolean;
  recommendations: RevenueOverviewRecommendation[];
  openCount: number;
  heatmap: HeatmapDay[];
  deferred: { detector: string; reason: string }[];
  lastGeneratedAtIso: string | null;
}

const rangeLabel = (
  min: number | null,
  max: number | null,
  reason: string | null,
  currency: string,
): string => {
  if (min != null && max != null) return `${formatMoney(min, currency)}–${formatMoney(max, currency)}`;
  return reason ? `Estimate unavailable — ${reason}` : "Estimate unavailable";
};

/** Read-only Overview model for the Recommended Actions list + the pricing heatmap. */
export async function buildRevenueOverview(prisma: PrismaClient, opts: { now?: Date } = {}): Promise<RevenueOverview> {
  const now = opts.now ?? new Date();
  const cfg = await prisma.propertyConfig.findFirst();
  const timezone = cfg?.timezone ?? "Asia/Tbilisi";
  const currency = cfg?.currency ?? "USD";
  const today = DateTime.fromJSDate(now, { zone: "utc" }).setZone(timezone).toISODate() ?? isoFromDb(now);
  const heatEnd = shiftIso(today, HEATMAP_DAYS);

  const [openRecs, rooms, priceRows, latestRun, lastGen] = await Promise.all([
    prisma.recommendation.findMany({
      where: { status: "PENDING", expiresAt: { gt: now } },
      orderBy: [{ confidenceScore: "desc" }, { stayDateStart: "asc" }],
    }),
    prisma.room.findMany({ orderBy: { sortOrder: "asc" }, select: { id: true, name: true } }),
    loadPriceRows(prisma),
    prisma.snapshotRun.findFirst({ where: { status: "SUCCESS" }, orderBy: { captureDate: "desc" } }),
    prisma.recommendation.findFirst({ orderBy: { generatedAt: "desc" }, select: { generatedAt: true } }),
  ]);

  // state per (room, night) for the heatmap window
  const stateByRoomDate = new Map<string, Map<string, SnapshotState>>();
  for (const r of rooms) stateByRoomDate.set(r.id, new Map());
  if (latestRun) {
    const snap = await prisma.availabilitySnapshot.findMany({
      where: { captureDate: latestRun.captureDate, stayDate: { gte: toDbDate(today), lt: toDbDate(heatEnd) } },
      select: { roomId: true, stayDate: true, state: true },
    });
    for (const s of snap) stateByRoomDate.get(s.roomId)?.set(isoFromDb(s.stayDate), s.state);
  } else {
    const inv = await buildInventory(prisma, { from: today, to: heatEnd });
    for (const day of inv.days) {
      for (const room of day.rooms) {
        const state: SnapshotState =
          room.occupiedBy === null ? "AVAILABLE" : room.occupiedBy.countsAsUnavailable ? "OCCUPIED" : "BLOCKED";
        stateByRoomDate.get(room.roomId)?.set(day.date, state);
      }
    }
  }

  const recCovers = (r: (typeof openRecs)[number], roomId: string, dateIso: string): boolean => {
    const start = isoFromDb(r.stayDateStart);
    const end = isoFromDb(r.stayDateEnd);
    const roomOk = r.roomId === null || r.roomId === roomId;
    return roomOk && start <= dateIso && dateIso < end;
  };

  const heatmap: HeatmapDay[] = eachDayIso(today, heatEnd).map((date) => {
    const dt = DateTime.fromISO(date, { zone: "utc" });
    const roomCells: HeatmapRoomCell[] = rooms.map((room) => {
      const state = stateByRoomDate.get(room.id)?.get(date) ?? "AVAILABLE";
      const price = resolveRoomPrice(priceRows, room.id, date);
      const rec = openRecs.find((r) => recCovers(r, room.id, date));
      return {
        roomId: room.id,
        roomName: room.name,
        state,
        priceMinor: price?.amountMinor ?? null,
        recommendation: rec
          ? {
              id: rec.id,
              kind: rec.kind,
              recommendedMinMinor: rec.recommendedMinMinor,
              recommendedMaxMinor: rec.recommendedMaxMinor,
              confidence: rec.confidence,
              reasons: rec.reasons,
            }
          : null,
      };
    });

    const kinds = new Set(roomCells.map((c) => c.recommendation?.kind).filter(Boolean));
    let cell: HeatCell;
    if (kinds.has("INCREASE_PRICE")) cell = "raise";
    else if (kinds.has("DECREASE_PRICE")) cell = "reduce";
    else if (kinds.has("INVESTIGATE")) cell = "review";
    else if (roomCells.some((c) => c.priceMinor != null && c.state === "AVAILABLE")) cell = "hold";
    else cell = "insufficient";

    return { date, isWeekend: dt.weekday === 6 || dt.weekday === 7, cell, rooms: roomCells };
  });

  const recommendations: RevenueOverviewRecommendation[] = openRecs.slice(0, OVERVIEW_RECOMMENDATION_LIMIT).map((r) => ({
    id: r.id,
    detector: r.detector,
    kind: r.kind,
    status: r.status,
    roomName: r.roomName,
    stayDateStart: isoFromDb(r.stayDateStart),
    stayDateEnd: isoFromDb(r.stayDateEnd),
    currentLabel: r.currentAmountMinor != null ? formatMoney(r.currentAmountMinor, currency) : "not set",
    recommendedLabel: rangeLabel(r.recommendedMinMinor, r.recommendedMaxMinor, r.estimateUnavailableReason, currency),
    confidence: r.confidence,
    confidenceScore: r.confidenceScore,
    reasons: r.reasons,
    impactLabel:
      r.impactMaxMinor != null
        ? `up to ${formatMoney(r.impactMaxMinor, currency)}`
        : null,
    impactDisclaimer: r.impactDisclaimer,
    generatedAtIso: r.generatedAt.toISOString(),
    expiresAtIso: r.expiresAt.toISOString(),
  }));

  return {
    currency,
    today,
    outboundSyncPaused: !(cfg?.outboundSyncEnabled ?? false),
    recommendations,
    openCount: openRecs.length,
    heatmap,
    deferred: DEFERRED_DETECTORS,
    lastGeneratedAtIso: lastGen?.generatedAt.toISOString() ?? null,
  };
}
