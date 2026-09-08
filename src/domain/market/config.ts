/**
 * Tunable constants for Phase 3 — comparable-competitor market intelligence.
 * Every threshold and weight lives here so nothing downstream carries a magic
 * number. All competitor data is manually curated; nothing here drives any
 * automated collection.
 */

import type { ComparabilityComponentKey, SelfProfile } from "./types";

/**
 * Cottage Woodside's own profile — the fixed reference every competitor is
 * scored against. Kept as a documented constant (not a DB row) because it is a
 * single, slow-changing fact about the real property. A later pass could move
 * this into PropertyConfig if a second property is ever added.
 */
export const COTTAGE_WOODSIDE_PROFILE: SelfProfile = {
  propertyType: "cabin",
  bedrooms: 5,
  capacity: 12,
  priceSegment: "MID",
  amenities: [
    "mountain_view",
    "fireplace",
    "balcony",
    "forest_setting",
    "hiking_trailhead",
    "parking",
    "full_kitchen",
  ],
};

/** Beyond this distance a competitor contributes nothing to the location component. */
export const MAX_RELEVANT_KM = 40;
/** Location component when the admin has not recorded a distance (mild "unknown" penalty). */
export const LOCATION_UNKNOWN = 0.4;
/** Neutral value for any component whose inputs the admin has not filled in. */
export const COMPONENT_UNKNOWN = 0.5;
/** Review count at/above which a rating is treated as a fully-confident signal. */
export const RATING_CONFIDENT_REVIEWS = 40;

/**
 * Comparability score = Σ weightᵢ · componentᵢ, each component in [0,1], so the
 * score is in [0,1]. Documented in scoring.ts. Weights sum to 1.
 *   location        — proximity to Cottage Woodside (from the admin's distanceKm)
 *   propertyType    — exact type match (cabin vs cabin) beats a mismatch
 *   capacity        — closeness of guest capacity AND bedroom count
 *   amenityOverlap  — Jaccard overlap of amenity tags
 *   ratingSignal    — how much manually-observed rating evidence exists
 *   segmentAlignment— admin's price-segment judgement vs ours
 *   manualPriority   — the admin's own -2..+2 nudge, mapped to [0,1]
 */
export const COMPARABILITY_WEIGHTS: Record<ComparabilityComponentKey, number> = {
  location: 0.25,
  propertyType: 0.12,
  capacity: 0.18,
  amenityOverlap: 0.18,
  ratingSignal: 0.07,
  segmentAlignment: 0.1,
  manualPriority: 0.1,
};

export const SCORE_STRONG = 0.66;
export const SCORE_MODERATE = 0.4;

/** A competitor is counted in Market Pulse if enabled AND (pinned OR score ≥ this). */
export const INCLUDE_THRESHOLD = 0.4;

/** Minimum competitors — counted, in one currency, with a real logged price — before Market Pulse states a range/median. */
export const MIN_COMPARABLES_FOR_PULSE = 3;

/** An observed price older than this many days is flagged as stale in Market Pulse. */
export const MARKET_STALE_DAYS = 21;
