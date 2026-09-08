import {
  COMPARABILITY_WEIGHTS,
  COMPONENT_UNKNOWN,
  COTTAGE_WOODSIDE_PROFILE,
  INCLUDE_THRESHOLD,
  LOCATION_UNKNOWN,
  MAX_RELEVANT_KM,
  RATING_CONFIDENT_REVIEWS,
  SCORE_MODERATE,
  SCORE_STRONG,
} from "./config";
import type {
  ComparabilityBreakdown,
  ComparabilityBucket,
  ComparabilityComponentKey,
  ScorableCompetitor,
  ScoreComponent,
  SelfProfile,
} from "./types";

const clamp01 = (n: number): number => Math.max(0, Math.min(1, n));
const round2 = (n: number): number => Math.round(n * 100) / 100;

const SEGMENT_ORDER = { BUDGET: 0, MID: 1, PREMIUM: 2 } as const;

/** proximity: full credit at 0 km, linear to zero at MAX_RELEVANT_KM; unknown → mild penalty */
function locationValue(distanceKm: number | null): { value: number; note: string } {
  if (distanceKm == null) return { value: LOCATION_UNKNOWN, note: "no distance recorded — mild unknown penalty" };
  const v = clamp01(1 - distanceKm / MAX_RELEVANT_KM);
  return { value: round2(v), note: `${distanceKm} km away (relevant within ${MAX_RELEVANT_KM} km)` };
}

/** exact type match beats a mismatch; either side unknown → neutral */
function propertyTypeValue(compType: string | null, self: SelfProfile): { value: number; note: string } {
  if (!compType) return { value: COMPONENT_UNKNOWN, note: "no property type recorded" };
  const match = compType.trim().toLowerCase() === self.propertyType.toLowerCase();
  return match
    ? { value: 1, note: `same type ("${self.propertyType}")` }
    : { value: 0.3, note: `different type ("${compType}" vs "${self.propertyType}")` };
}

/** average of guest-capacity closeness and bedroom-count closeness; each unknown side → neutral */
function capacityValue(comp: ScorableCompetitor, self: SelfProfile): { value: number; note: string } {
  const closeness = (a: number | null, ref: number): number =>
    a == null ? COMPONENT_UNKNOWN : clamp01(1 - Math.abs(a - ref) / ref);
  const capC = closeness(comp.capacity, self.capacity);
  const bedC = closeness(comp.bedrooms, self.bedrooms);
  const v = round2((capC + bedC) / 2);
  const parts: string[] = [];
  parts.push(comp.capacity == null ? "capacity unknown" : `sleeps ${comp.capacity} vs ${self.capacity}`);
  parts.push(comp.bedrooms == null ? "bedrooms unknown" : `${comp.bedrooms} bd vs ${self.bedrooms} bd`);
  return { value: v, note: parts.join(", ") };
}

/** Jaccard overlap of amenity tags */
function amenityOverlapValue(compAmenities: string[], self: SelfProfile): { value: number; note: string } {
  const norm = (s: string) => s.trim().toLowerCase();
  const a = new Set(compAmenities.map(norm).filter(Boolean));
  const b = new Set(self.amenities.map(norm));
  if (a.size === 0) return { value: 0, note: "no amenities recorded" };
  let inter = 0;
  for (const x of a) if (b.has(x)) inter += 1;
  const union = new Set([...a, ...b]).size;
  const v = round2(inter / union);
  return { value: v, note: `${inter} shared of ${union} distinct amenities` };
}

/** how much manually-observed rating evidence exists (NOT how good the rating is) */
function ratingSignalValue(rating: number | null, reviewCount: number | null): { value: number; note: string } {
  if (rating == null || reviewCount == null) return { value: 0, note: "no rating / review count logged" };
  const v = round2(clamp01(reviewCount / RATING_CONFIDENT_REVIEWS));
  return { value: v, note: `${rating}★ from ${reviewCount} reviews (confident at ${RATING_CONFIDENT_REVIEWS}+)` };
}

/** admin's price-segment judgement vs ours: same → 1, adjacent → 0.5, opposite → 0.1 */
function segmentAlignmentValue(seg: ScorableCompetitor["priceSegment"], self: SelfProfile): { value: number; note: string } {
  if (!seg) return { value: COMPONENT_UNKNOWN, note: "no price segment recorded" };
  const d = Math.abs(SEGMENT_ORDER[seg] - SEGMENT_ORDER[self.priceSegment]);
  const v = d === 0 ? 1 : d === 1 ? 0.5 : 0.1;
  return { value: v, note: d === 0 ? `same segment (${seg})` : `${seg} vs ${self.priceSegment}` };
}

/** the admin's -2..+2 nudge, mapped linearly onto [0,1] (0 → 0.5) */
function manualPriorityValue(priority: number): { value: number; note: string } {
  const p = Math.max(-2, Math.min(2, priority));
  const v = round2(clamp01(0.5 + p * 0.25));
  return { value: v, note: p === 0 ? "no admin nudge" : `admin priority ${p > 0 ? "+" : ""}${p}` };
}

function bucketFor(score: number): ComparabilityBucket {
  return score >= SCORE_STRONG ? "STRONG" : score >= SCORE_MODERATE ? "MODERATE" : "WEAK";
}

/**
 * Transparent comparability score for one competitor, in the same spirit as the
 * Phase 2 confidence formula: a weighted sum of named 0..1 components. The
 * returned `components` map shows every value, its weight, and its contribution
 * so the UI can explain exactly why a competitor scored the way it did.
 *
 * `included` is a SEPARATE decision from the score: a disabled competitor is
 * never included; a pinned one is always included; otherwise it is included when
 * the score clears INCLUDE_THRESHOLD.
 */
export function scoreComparability(
  comp: ScorableCompetitor,
  self: SelfProfile = COTTAGE_WOODSIDE_PROFILE,
): ComparabilityBreakdown {
  const raw: Record<ComparabilityComponentKey, { value: number; note: string }> = {
    location: locationValue(comp.distanceKm),
    propertyType: propertyTypeValue(comp.propertyType, self),
    capacity: capacityValue(comp, self),
    amenityOverlap: amenityOverlapValue(comp.amenities, self),
    ratingSignal: ratingSignalValue(comp.rating, comp.reviewCount),
    segmentAlignment: segmentAlignmentValue(comp.priceSegment, self),
    manualPriority: manualPriorityValue(comp.manualPriority),
  };

  const components = {} as Record<ComparabilityComponentKey, ScoreComponent>;
  let score = 0;
  for (const key of Object.keys(COMPARABILITY_WEIGHTS) as ComparabilityComponentKey[]) {
    const weight = COMPARABILITY_WEIGHTS[key];
    const value = clamp01(raw[key].value);
    const contribution = round2(value * weight);
    components[key] = { value, weight, contribution, note: raw[key].note };
    score += value * weight;
  }
  score = round2(score);
  const bucket = bucketFor(score);

  let included: boolean;
  let includeReason: string;
  if (!comp.enabled) {
    included = false;
    includeReason = "disabled by admin — not counted or scored-in";
  } else if (comp.pinned) {
    included = true;
    includeReason = `pinned by admin — counted regardless of the ${score.toFixed(2)} score`;
  } else if (score >= INCLUDE_THRESHOLD) {
    included = true;
    includeReason = `score ${score.toFixed(2)} ≥ ${INCLUDE_THRESHOLD} threshold`;
  } else {
    included = false;
    includeReason = `score ${score.toFixed(2)} below the ${INCLUDE_THRESHOLD} threshold — pin it to force inclusion`;
  }

  return { score, bucket, components, included, includeReason };
}
