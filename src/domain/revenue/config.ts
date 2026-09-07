import { SNAPSHOT_WINDOW_DAYS } from "@/domain/analytics/config";

/**
 * Tunable constants for the deterministic Revenue Engine (Phase 2).
 * No magic numbers downstream; every threshold and weight lives here.
 */

/** Forward window the engine scores. Reuses the Phase 1 snapshot window (120). */
export const REVENUE_WINDOW_DAYS = SNAPSHOT_WINDOW_DAYS;

/** A recommendation stays "fresh" for two daily regens. */
export const RECOMMENDATION_TTL_HOURS = 48;

/** How many days the Overview pricing heatmap renders. */
export const HEATMAP_DAYS = 60;

/** How many open recommendations the Overview "Recommended Actions" list shows. */
export const OVERVIEW_RECOMMENDATION_LIMIT = 20;

/** An orphan night is an AVAILABLE run this short, bounded by non-available nights on BOTH sides. */
export const ORPHAN_MAX_GAP_NIGHTS = 2;

/** How far ahead weak-demand / strong-pace recommendations are emitted. */
export const WEAK_DEMAND_LOOKAHEAD_DAYS = 45;
export const STRONG_PACE_LOOKAHEAD_DAYS = 60;

/**
 * Weak demand: fires when the property's OWN next-30-day occupancy is at/below
 * this AND its OWN trailing 7-day booking pace is not positive. No external
 * baseline — the comparison is the property against its own momentum.
 */
export const WEAK_DEMAND_OCCUPANCY_CEIL_PCT = 45;

/**
 * Strong own pace: the property's OWN next-30-day occupancy is at/above this AND
 * its OWN trailing pace is positive. This is booking momentum, NOT market demand
 * — it never claims anything about comparable properties or external signals.
 */
export const STRONG_PACE_OCCUPANCY_FLOOR_PCT = 82;

/** Last-minute: an available night this close to check-in, with weak own signals. */
export const LAST_MINUTE_DAYS = 14;

/** Price inconsistency: adjacent comparable priced nights differing by more than this. */
export const PRICE_INCONSISTENCY_PCT = 25;

/** Recommended price band as multipliers of the current price (bounded, deterministic). */
export const CUT_RANGE = {
  weak_demand: [0.88, 0.95],
  orphan_night: [0.8, 0.9],
  last_minute: [0.85, 0.93],
} as const;
export const RAISE_RANGE = {
  strong_own_pace: [1.05, 1.12],
} as const;

/** Hard sanity band — validateRecommendationDraft rejects any recommended price outside this. */
export const REC_PRICE_FLOOR_MULT = 0.6;
export const REC_PRICE_CEIL_MULT = 1.4;

/**
 * Confidence score = Σ weightᵢ · componentᵢ, each component in [0,1], so the
 * score is in [0,1]. Documented in buildConfidence() (recommend.ts).
 *   determinism — 1.0 for a pure calendar fact (orphan night), 0.9 for a
 *                 price-inconsistency comparison, 0.5 for a demand/pace signal.
 *   priceKnown  — 1 when a current manual price exists for the date, else 0.
 *   dataQuality — from the Phase 1 quality module: fresh + both platforms
 *                 covered → 1.0; fresh snapshot → 0.7; stale snapshot → 0.45;
 *                 no snapshot (live occupancy read) → 0.3.
 *   history     — min(1, snapshotHistoryDays / PACE_FULL_HISTORY_DAYS); 0 when
 *                 booking-pace history is insufficient.
 *   magnitude   — how far the triggering signal is past its threshold, 0..1.
 */
export const CONFIDENCE_WEIGHTS = {
  determinism: 0.3,
  priceKnown: 0.2,
  dataQuality: 0.2,
  history: 0.15,
  magnitude: 0.15,
} as const;

export const CONFIDENCE_HIGH = 0.7;
export const CONFIDENCE_MEDIUM = 0.45;

/** Snapshot history at/above this counts as a full "history" confidence component. */
export const PACE_FULL_HISTORY_DAYS = 30;

/**
 * Opportunity types that CANNOT be computed yet because they need data this
 * phase does not have. They are reported explicitly (engine result `deferred`),
 * never implemented-but-returning-null.
 */
export const DEFERRED_DETECTORS: { detector: string; reason: string }[] = [
  {
    detector: "underpriced_vs_market",
    reason:
      "insufficient data — market intelligence not yet available (needs comparable-property pricing, Phase 3)",
  },
  {
    detector: "high_market_demand",
    reason:
      "insufficient data — market intelligence not yet available (needs external demand signals: weather / holidays / events, Phase 4)",
  },
];
