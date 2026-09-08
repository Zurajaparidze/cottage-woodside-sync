import type { Prisma, PrismaClient } from "@prisma/client";
import { DateTime } from "luxon";
import { eachDayIso, isoFromDb, shiftIso, toDbDate } from "@/lib/dates";
import { redactStr } from "@/lib/log";
import { buildInventory } from "@/domain/inventory";
import { computeOccupancy } from "@/domain/analytics/occupancy";
import { computeBookingPace } from "@/domain/analytics/pace";
import { computeDataQuality } from "@/domain/analytics/quality";
import { DEFERRED_DETECTORS, REVENUE_WINDOW_DAYS } from "./config";
import { buildFeatures } from "./features";
import { detectOpportunities } from "./detectors";
import { buildDraft } from "./recommend";
import { resolveRoomPrice, loadPriceRows } from "./price";
import { validateRecommendationDraft } from "./validate";
import type { Platform, RecommendationDraft, RevenueContext, RevenueEngineResult, SnapshotState } from "./types";

function draftComputedData(
  d: RecommendationDraft,
  now: Date,
): Omit<Prisma.RecommendationUncheckedUpdateInput, "id" | "fingerprint" | "status"> {
  return {
    detector: d.detector,
    kind: d.kind,
    platform: d.platform,
    currency: d.currency,
    roomId: d.roomId,
    roomName: d.roomName,
    stayDateStart: toDbDate(d.stayDateStart),
    stayDateEnd: toDbDate(d.stayDateEnd),
    currentAmountMinor: d.currentAmountMinor,
    recommendedMinMinor: d.recommendedMinMinor,
    recommendedMaxMinor: d.recommendedMaxMinor,
    estimateUnavailableReason: d.estimateUnavailableReason,
    confidence: d.confidence,
    confidenceScore: d.confidenceScore,
    signals: d.signals as Prisma.InputJsonValue,
    reasons: d.reasons,
    impactMinMinor: d.impactMinMinor,
    impactMaxMinor: d.impactMaxMinor,
    impactDisclaimer: d.impactDisclaimer,
    generatedAt: now,
    expiresAt: d.expiresAt,
  };
}

/**
 * The deterministic Revenue Engine. Reads current canonical state + manual
 * prices + the Phase 1 analytics (occupancy / pace / quality — reused, not
 * recomputed), detects the honestly-computable opportunities, validates every
 * draft for traceability, and upserts recommendations idempotently by
 * fingerprint. Market-demand / competitor detectors are reported as `deferred`,
 * never implemented-returning-null.
 */
export async function runRevenueEngine(
  prisma: PrismaClient,
  opts: { now?: Date } = {},
): Promise<RevenueEngineResult> {
  const now = opts.now ?? new Date();
  const cfg = await prisma.propertyConfig.findFirst();
  const timezone = cfg?.timezone ?? "Asia/Tbilisi";
  const currency = cfg?.currency ?? "USD";
  const platformCurrency = {
    AIRBNB: cfg?.airbnbCurrency ?? "USD",
    BOOKING: cfg?.bookingCurrency ?? "GEL",
  } as const;
  const today = DateTime.fromJSDate(now, { zone: "utc" }).setZone(timezone).toISODate() ?? isoFromDb(now);
  const windowEnd = shiftIso(today, REVENUE_WINDOW_DAYS);
  const stayDates = eachDayIso(today, windowEnd);

  const [occupancy, pace, quality, rooms, priceRows, latestRun] = await Promise.all([
    computeOccupancy(prisma, { now }),
    computeBookingPace(prisma),
    computeDataQuality(prisma, { now }),
    prisma.room.findMany({ orderBy: { sortOrder: "asc" }, select: { id: true, name: true } }),
    loadPriceRows(prisma),
    prisma.snapshotRun.findFirst({ where: { status: "SUCCESS" }, orderBy: { captureDate: "desc" } }),
  ]);

  // state per (room, night) — from the latest snapshot, or live if none yet
  const stateByRoomDate = new Map<string, Map<string, SnapshotState>>();
  for (const r of rooms) stateByRoomDate.set(r.id, new Map());
  if (latestRun) {
    const snap = await prisma.availabilitySnapshot.findMany({
      where: { captureDate: latestRun.captureDate, stayDate: { gte: toDbDate(today), lt: toDbDate(windowEnd) } },
      select: { roomId: true, stayDate: true, state: true },
    });
    for (const s of snap) stateByRoomDate.get(s.roomId)?.set(isoFromDb(s.stayDate), s.state);
  } else {
    const inv = await buildInventory(prisma, { from: today, to: windowEnd });
    for (const day of inv.days) {
      for (const room of day.rooms) {
        const state: SnapshotState =
          room.occupiedBy === null ? "AVAILABLE" : room.occupiedBy.countsAsUnavailable ? "OCCUPIED" : "BLOCKED";
        stateByRoomDate.get(room.roomId)?.set(day.date, state);
      }
    }
  }

  const win = (d: number) => occupancy.windows.find((w) => w.windowDays === d);
  const paceWin = (d: number) => {
    const w = pace.windows.find((x) => x.windowDays === d);
    return w?.status === "ok" ? (w.trailing?.net ?? null) : null;
  };
  const ctx: RevenueContext = {
    today,
    timezone,
    currency,
    platformCurrency,
    outboundSyncPaused: !(cfg?.outboundSyncEnabled ?? false),
    occupancyPct: { d30: win(30)?.all.occupancyPct ?? 0, d60: win(60)?.all.occupancyPct ?? 0, d90: win(90)?.all.occupancyPct ?? 0 },
    occupancySource: occupancy.source,
    paceInsufficientHistory: pace.insufficientHistory,
    paceNet: { d7: paceWin(7), d14: paceWin(14), d30: paceWin(30) },
    snapshotHistoryDays: pace.historyDays,
    quality: {
      hasAnySnapshot: quality.hasAnySnapshot,
      stale: quality.stale,
      bothPlatformsCovered: quality.coverage.airbnb && quality.coverage.booking,
    },
  };

  const features = buildFeatures({ today, rooms, stayDates, stateByRoomDate, priceRows });
  const { opportunities, limited } = detectOpportunities(features, ctx);

  const priceFor = (
    roomId: string,
    platform: Platform,
    dateIso: string,
  ): { amountMinor: number; currency: string } | null => {
    const r = resolveRoomPrice(priceRows, roomId, platform, dateIso);
    return r ? { amountMinor: r.amountMinor, currency: r.currency } : null;
  };

  const drafts = opportunities.map((o) => buildDraft(o, ctx, priceFor, now));

  const valid: RecommendationDraft[] = [];
  const rejected: RevenueEngineResult["rejected"] = [];
  for (const d of drafts) {
    const res = validateRecommendationDraft(d);
    if (res.ok) valid.push(d);
    else rejected.push({ fingerprint: d.fingerprint, detector: d.detector, violations: res.violations });
  }

  let created = 0;
  let updated = 0;
  let expired = 0;
  const validFingerprints = new Set(valid.map((d) => d.fingerprint));

  try {
    await prisma.$transaction(async (tx) => {
      for (const d of valid) {
        const existing = await tx.recommendation.findUnique({ where: { fingerprint: d.fingerprint } });
        if (!existing) {
          const rec = await tx.recommendation.create({
            data: {
              fingerprint: d.fingerprint,
              status: "PENDING",
              ...draftComputedData(d, now),
            } as Prisma.RecommendationUncheckedCreateInput,
          });
          await tx.recommendationAction.create({ data: { recommendationId: rec.id, kind: "GENERATED" } });
          created += 1;
        } else if (existing.status === "PENDING") {
          await tx.recommendation.update({ where: { id: existing.id }, data: draftComputedData(d, now) });
          updated += 1;
        }
        // APPROVED / DISMISSED / APPLIED_EXTERNALLY: left exactly as the human left them
      }

      // expire live PENDING recs whose signal no longer fires
      const stale = await tx.recommendation.findMany({
        where: { status: "PENDING", expiresAt: { gt: now }, fingerprint: { notIn: [...validFingerprints] } },
        select: { id: true },
      });
      for (const s of stale) {
        await tx.recommendation.update({ where: { id: s.id }, data: { expiresAt: now } });
        await tx.recommendationAction.create({
          data: { recommendationId: s.id, kind: "SUPERSEDED", note: "signal no longer present" },
        });
        expired += 1;
      }
    });
  } catch (err) {
    return {
      ranAt: now.toISOString(),
      windowDays: REVENUE_WINDOW_DAYS,
      featuresCount: features.length,
      opportunities: opportunities.length,
      created,
      updated,
      expired,
      rejected: [
        ...rejected,
        { fingerprint: "-", detector: "persist", violations: [redactStr(err instanceof Error ? err.message : String(err))] },
      ],
      deferred: DEFERRED_DETECTORS,
      limited,
    };
  }

  return {
    ranAt: now.toISOString(),
    windowDays: REVENUE_WINDOW_DAYS,
    featuresCount: features.length,
    opportunities: opportunities.length,
    created,
    updated,
    expired,
    rejected,
    deferred: DEFERRED_DETECTORS,
    limited,
  };
}
