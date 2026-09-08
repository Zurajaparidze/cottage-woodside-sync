import type { PrismaClient } from "@prisma/client";
import { DateTime } from "luxon";
import { eachDayIso, isoFromDb, shiftIso, toDbDate } from "@/lib/dates";
import { buildInventory } from "@/domain/inventory";
import { DEFERRED_DETECTORS, HEATMAP_DAYS, OVERVIEW_RECOMMENDATION_LIMIT } from "./config";
import { formatMoney } from "./money";
import { loadPriceRows, resolveRoomPlatformPrices, PRICE_PLATFORMS } from "./price";
import type { Platform, SnapshotState } from "./types";

export type HeatCell = "raise" | "reduce" | "review" | "hold" | "insufficient";

const platformLabel = (p: Platform): string => (p === "AIRBNB" ? "Airbnb" : "Booking.com");

export interface HeatmapPlatformPrice {
  platform: Platform;
  currency: string;
  amountMinor: number;
  /** "$90" / "₾230" — pre-formatted so the UI never has to guess the symbol */
  label: string;
}

export interface HeatmapPlatformRec {
  id: string;
  platform: Platform | null;
  currency: string | null;
  kind: string;
  recommendedMinMinor: number | null;
  recommendedMaxMinor: number | null;
  /** "$72–$81 on Airbnb" / "review" / "set a price" */
  recommendedLabel: string;
  confidence: string;
  reasons: string[];
}

export interface HeatmapRoomCell {
  roomId: string;
  roomName: string;
  state: SnapshotState;
  /** 0–2 entries — one per platform that has a manual price for this night */
  platformPrices: HeatmapPlatformPrice[];
  /** 0–2 entries — open recommendations covering this (room, night), by platform */
  recommendations: HeatmapPlatformRec[];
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
  platform: string | null;
  currency: string | null;
  roomName: string | null;
  stayDateStart: string;
  stayDateEnd: string;
  currentLabel: string; // "$95 on Airbnb" | "not set on Airbnb or Booking.com"
  recommendedLabel: string; // "$84–$90 on Airbnb" | "Estimate unavailable — …"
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
  airbnbCurrency: string;
  bookingCurrency: string;
  today: string;
  outboundSyncPaused: boolean;
  recommendations: RevenueOverviewRecommendation[];
  openCount: number;
  heatmap: HeatmapDay[];
  deferred: { detector: string; reason: string }[];
  lastGeneratedAtIso: string | null;
}

const currentPriceLabel = (amountMinor: number | null, currency: string | null, platform: string | null): string => {
  if (amountMinor != null && currency != null && platform != null) {
    return `${formatMoney(amountMinor, currency)} on ${platformLabel(platform as Platform)}`;
  }
  if (platform != null) return `not set on ${platformLabel(platform as Platform)}`;
  return "not set on Airbnb or Booking.com";
};

const rangeLabel = (
  min: number | null,
  max: number | null,
  reason: string | null,
  currency: string | null,
  platform: string | null,
): string => {
  if (min != null && max != null && currency != null && platform != null) {
    return `${formatMoney(min, currency)}–${formatMoney(max, currency)} on ${platformLabel(platform as Platform)}`;
  }
  return reason ? `Estimate unavailable — ${reason}` : "Estimate unavailable";
};

/** Read-only Overview model for the Recommended Actions list + the pricing heatmap. */
export async function buildRevenueOverview(prisma: PrismaClient, opts: { now?: Date } = {}): Promise<RevenueOverview> {
  const now = opts.now ?? new Date();
  const cfg = await prisma.propertyConfig.findFirst();
  const timezone = cfg?.timezone ?? "Asia/Tbilisi";
  const currency = cfg?.currency ?? "USD";
  const airbnbCurrency = cfg?.airbnbCurrency ?? "USD";
  const bookingCurrency = cfg?.bookingCurrency ?? "GEL";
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
      const resolved = resolveRoomPlatformPrices(priceRows, room.id, date);
      const platformPrices: HeatmapPlatformPrice[] = [];
      for (const p of PRICE_PLATFORMS) {
        const rp = resolved[p];
        if (rp) {
          platformPrices.push({
            platform: p,
            currency: rp.currency,
            amountMinor: rp.amountMinor,
            label: formatMoney(rp.amountMinor, rp.currency),
          });
        }
      }
      const recommendations: HeatmapPlatformRec[] = openRecs
        .filter((r) => recCovers(r, room.id, date))
        .map((rec) => ({
          id: rec.id,
          platform: rec.platform,
          currency: rec.currency,
          kind: rec.kind,
          recommendedMinMinor: rec.recommendedMinMinor,
          recommendedMaxMinor: rec.recommendedMaxMinor,
          recommendedLabel:
            rec.kind === "INVESTIGATE"
              ? rec.platform
                ? `review ${platformLabel(rec.platform)}`
                : "review"
              : rangeLabel(
                  rec.recommendedMinMinor,
                  rec.recommendedMaxMinor,
                  rec.estimateUnavailableReason,
                  rec.currency,
                  rec.platform,
                ),
          confidence: rec.confidence,
          reasons: rec.reasons,
        }));
      return { roomId: room.id, roomName: room.name, state, platformPrices, recommendations };
    });

    const kinds = new Set(roomCells.flatMap((c) => c.recommendations.map((r) => r.kind)));
    let cell: HeatCell;
    if (kinds.has("INCREASE_PRICE")) cell = "raise";
    else if (kinds.has("DECREASE_PRICE")) cell = "reduce";
    else if (kinds.has("INVESTIGATE")) cell = "review";
    else if (roomCells.some((c) => c.platformPrices.length > 0 && c.state === "AVAILABLE")) cell = "hold";
    else cell = "insufficient";

    return { date, isWeekend: dt.weekday === 6 || dt.weekday === 7, cell, rooms: roomCells };
  });

  const recommendations: RevenueOverviewRecommendation[] = openRecs.slice(0, OVERVIEW_RECOMMENDATION_LIMIT).map((r) => ({
    id: r.id,
    detector: r.detector,
    kind: r.kind,
    status: r.status,
    platform: r.platform,
    currency: r.currency,
    roomName: r.roomName,
    stayDateStart: isoFromDb(r.stayDateStart),
    stayDateEnd: isoFromDb(r.stayDateEnd),
    currentLabel: currentPriceLabel(r.currentAmountMinor, r.currency, r.platform),
    recommendedLabel: rangeLabel(r.recommendedMinMinor, r.recommendedMaxMinor, r.estimateUnavailableReason, r.currency, r.platform),
    confidence: r.confidence,
    confidenceScore: r.confidenceScore,
    reasons: r.reasons,
    impactLabel:
      r.impactMaxMinor != null && r.currency != null
        ? `up to ${formatMoney(r.impactMaxMinor, r.currency)}${r.platform ? ` on ${platformLabel(r.platform)}` : ""}`
        : null,
    impactDisclaimer: r.impactDisclaimer,
    generatedAtIso: r.generatedAt.toISOString(),
    expiresAtIso: r.expiresAt.toISOString(),
  }));

  return {
    currency,
    airbnbCurrency,
    bookingCurrency,
    today,
    outboundSyncPaused: !(cfg?.outboundSyncEnabled ?? false),
    recommendations,
    openCount: openRecs.length,
    heatmap,
    deferred: DEFERRED_DETECTORS,
    lastGeneratedAtIso: lastGen?.generatedAt.toISOString() ?? null,
  };
}
