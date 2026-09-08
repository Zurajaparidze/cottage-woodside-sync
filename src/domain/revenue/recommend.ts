import { createHash } from "node:crypto";
import {
  CONFIDENCE_HIGH,
  CONFIDENCE_MEDIUM,
  CONFIDENCE_WEIGHTS,
  CUT_RANGE,
  LAST_MINUTE_DAYS,
  PACE_FULL_HISTORY_DAYS,
  PRICE_INCONSISTENCY_PCT,
  RAISE_RANGE,
  RECOMMENDATION_TTL_HOURS,
  STRONG_PACE_OCCUPANCY_FLOOR_PCT,
  WEAK_DEMAND_OCCUPANCY_CEIL_PCT,
} from "./config";
import { formatMoney, roundToUnit } from "./money";
import type { Confidence, Opportunity, Platform, RecommendationDraft, RevenueContext } from "./types";

const platformLabel = (p: Platform): string => (p === "AIRBNB" ? "Airbnb" : "Booking.com");

const clamp01 = (n: number): number => Math.max(0, Math.min(1, n));
const round2 = (n: number): number => Math.round(n * 100) / 100;
const nightsBetween = (aIso: string, bIso: string): number =>
  Math.round((Date.parse(`${bIso}T00:00:00Z`) - Date.parse(`${aIso}T00:00:00Z`)) / 86_400_000);

function determinism(detector: Opportunity["detector"]): number {
  if (detector === "orphan_night") return 1.0;
  if (detector === "price_inconsistency") return 0.9;
  return 0.5;
}

function dataQualityScore(q: RevenueContext["quality"]): number {
  if (!q.hasAnySnapshot) return 0.3;
  if (q.stale) return 0.45;
  return q.bothPlatformsCovered ? 1.0 : 0.7;
}

/** Transparent confidence: weighted sum of signal-strength components, each 0..1. */
export function buildConfidence(
  detector: Opportunity["detector"],
  priceKnown: boolean,
  ctx: RevenueContext,
  magnitude: number,
): { score: number; bucket: Confidence; components: Record<string, number> } {
  const components = {
    determinism: determinism(detector),
    priceKnown: priceKnown ? 1 : 0,
    dataQuality: dataQualityScore(ctx.quality),
    history: ctx.paceInsufficientHistory ? 0 : clamp01(ctx.snapshotHistoryDays / PACE_FULL_HISTORY_DAYS),
    magnitude: clamp01(magnitude),
  };
  const w = CONFIDENCE_WEIGHTS;
  const score = round2(
    w.determinism * components.determinism +
      w.priceKnown * components.priceKnown +
      w.dataQuality * components.dataQuality +
      w.history * components.history +
      w.magnitude * components.magnitude,
  );
  const bucket: Confidence = score >= CONFIDENCE_HIGH ? "HIGH" : score >= CONFIDENCE_MEDIUM ? "MEDIUM" : "LOW";
  return { score, bucket, components };
}

export const recFingerprint = (
  detector: string,
  platform: Platform | null,
  roomId: string | null,
  start: string,
  end: string,
): string => createHash("sha256").update(`${detector}|${platform ?? ""}|${roomId ?? ""}|${start}|${end}`).digest("hex");

const IMPACT_DISCLAIMER =
  "Rough planning figure, not a forecast — no demand model or historical price-elasticity is used; it assumes the date would otherwise go unsold.";

/**
 * Turn one opportunity into a persistable draft. A recommended price range is
 * produced ONLY when a current manual price exists AND the opportunity implies a
 * move; otherwise `recommendedMin/Max` are null with a stated reason. Every
 * number placed in `reasons` is also placed in `signals` (checked by
 * validateRecommendationDraft before this is persisted).
 */
export function buildDraft(
  opp: Opportunity,
  ctx: RevenueContext,
  priceFor: (roomId: string, platform: Platform, dateIso: string) => { amountMinor: number; currency: string } | null,
  now: Date,
): RecommendationDraft {
  const resolved =
    opp.roomId && opp.platform ? priceFor(opp.roomId, opp.platform, opp.stayDateStart) : null;
  const current = resolved?.amountMinor ?? null;
  const currency = resolved?.currency ?? null;
  const nights = nightsBetween(opp.stayDateStart, opp.stayDateEnd);

  let recMinMinor: number | null = null;
  let recMaxMinor: number | null = null;
  let estimateUnavailableReason: string | null = null;

  if (opp.kind !== "INVESTIGATE") {
    if (current == null) {
      estimateUnavailableReason =
        opp.platform == null
          ? `No Airbnb (${ctx.platformCurrency.AIRBNB}) or Booking.com (${ctx.platformCurrency.BOOKING}) price on record for this room on these dates — set one in Settings › Pricing to get a recommended range.`
          : `No ${platformLabel(opp.platform)} (${ctx.platformCurrency[opp.platform]}) price on record for this room on these dates — set one in Settings › Pricing to get a recommended range.`;
    } else {
      const band =
        opp.kind === "DECREASE_PRICE"
          ? CUT_RANGE[opp.detector as keyof typeof CUT_RANGE]
          : RAISE_RANGE[opp.detector as keyof typeof RAISE_RANGE];
      if (band) {
        recMinMinor = roundToUnit(current * band[0]);
        recMaxMinor = roundToUnit(current * band[1]);
      } else {
        estimateUnavailableReason = "No price band is defined for this opportunity type.";
      }
    }
  }

  const conf = buildConfidence(opp.detector, current != null, ctx, opp.magnitude);

  // impact range
  let impactMinMinor: number | null = null;
  let impactMaxMinor: number | null = null;
  let impactDisclaimer: string;
  if (current == null || recMinMinor == null || opp.kind === "INVESTIGATE") {
    impactDisclaimer =
      opp.kind === "INVESTIGATE"
        ? "No revenue estimate — this is a pricing-consistency check to review, not a specific move."
        : "No revenue estimate without a current price on record.";
  } else if (opp.kind === "DECREASE_PRICE") {
    const filledNights = opp.detector === "orphan_night" ? nights : Math.min(nights, 3);
    impactMinMinor = 0;
    impactMaxMinor = recMinMinor * filledNights;
    impactDisclaimer = IMPACT_DISCLAIMER;
  } else {
    const perNight = recMinMinor - current;
    impactMinMinor = 0;
    impactMaxMinor = Math.max(0, perNight) * Math.min(nights, 3);
    impactDisclaimer = `${IMPACT_DISCLAIMER} A higher rate also carries a risk the night does not sell at all.`;
  }

  const signals: Record<string, unknown> = {
    detector: opp.detector,
    platform: opp.platform,
    currency,
    ...opp.evidence,
    currentAmountMinor: current,
    recommendedMinMinor: recMinMinor,
    recommendedMaxMinor: recMaxMinor,
    windowNights: nights,
    daysToCheckIn: (opp.evidence.daysToCheckIn as number | undefined) ?? null,
    occupancyPct30: ctx.occupancyPct.d30,
    occupancyPct60: ctx.occupancyPct.d60,
    occupancyPct90: ctx.occupancyPct.d90,
    paceNet7: ctx.paceNet.d7,
    occupancySource: ctx.occupancySource,
    snapshotHistoryDays: ctx.snapshotHistoryDays,
    confidenceComponents: conf.components,
    thresholds: {
      weakDemandCeilPct: WEAK_DEMAND_OCCUPANCY_CEIL_PCT,
      strongPaceFloorPct: STRONG_PACE_OCCUPANCY_FLOOR_PCT,
      lastMinuteDays: LAST_MINUTE_DAYS,
      priceInconsistencyPct: PRICE_INCONSISTENCY_PCT,
    },
  };

  const reasons = [...opp.reasonParts];
  if (recMinMinor != null && recMaxMinor != null && current != null && currency != null && opp.platform != null) {
    reasons.push(
      `Suggested ${platformLabel(opp.platform)} range: ${formatMoney(recMinMinor, currency)}–${formatMoney(recMaxMinor, currency)} (current ${formatMoney(current, currency)} on ${platformLabel(opp.platform)}).`,
    );
  } else if (estimateUnavailableReason) {
    reasons.push(`Estimate unavailable — ${estimateUnavailableReason}`);
  }

  return {
    fingerprint: recFingerprint(opp.detector, opp.platform, opp.roomId, opp.stayDateStart, opp.stayDateEnd),
    detector: opp.detector,
    kind: opp.kind,
    platform: opp.platform,
    currency,
    roomId: opp.roomId,
    roomName: opp.roomName,
    stayDateStart: opp.stayDateStart,
    stayDateEnd: opp.stayDateEnd,
    currentAmountMinor: current,
    recommendedMinMinor: recMinMinor,
    recommendedMaxMinor: recMaxMinor,
    estimateUnavailableReason,
    confidence: conf.bucket,
    confidenceScore: conf.score,
    signals,
    reasons,
    impactMinMinor,
    impactMaxMinor,
    impactDisclaimer,
    expiresAt: new Date(now.getTime() + RECOMMENDATION_TTL_HOURS * 3_600_000),
  };
}
