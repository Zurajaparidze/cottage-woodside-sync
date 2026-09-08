/** Shared shapes for Phase 3 market intelligence. All inputs are admin-curated. */

export type PriceSegment = "BUDGET" | "MID" | "PREMIUM";
export type CompetitorTier = "PRIMARY" | "SECONDARY";
export type ComparabilityBucket = "STRONG" | "MODERATE" | "WEAK";

export type ComparabilityComponentKey =
  | "location"
  | "propertyType"
  | "capacity"
  | "amenityOverlap"
  | "ratingSignal"
  | "segmentAlignment"
  | "manualPriority";

/** Cottage Woodside's own profile — the fixed reference for scoring. */
export interface SelfProfile {
  propertyType: string;
  bedrooms: number;
  capacity: number;
  priceSegment: PriceSegment;
  amenities: string[];
}

/** The competitor attributes the scorer needs (a subset of the DB row). */
export interface ScorableCompetitor {
  distanceKm: number | null;
  propertyType: string | null;
  bedrooms: number | null;
  capacity: number | null;
  amenities: string[];
  rating: number | null;
  reviewCount: number | null;
  priceSegment: PriceSegment | null;
  manualPriority: number;
  enabled: boolean;
  pinned: boolean;
}

export interface ScoreComponent {
  /** the raw 0..1 component value */
  value: number;
  /** its weight in the sum */
  weight: number;
  /** value * weight — how much this component added to the score */
  contribution: number;
  /** plain-language reason for the value (shown in the UI) */
  note: string;
}

export interface ComparabilityBreakdown {
  score: number; // 0..1
  bucket: ComparabilityBucket;
  components: Record<ComparabilityComponentKey, ScoreComponent>;
  /** whether this competitor is counted in Market Pulse, and why */
  included: boolean;
  includeReason: string;
}

/* ─────────────── Market Pulse ─────────────── */

export interface MarketPulseObservation {
  competitorId: string;
  competitorName: string;
  amountMinor: number;
  currency: string;
  observedOn: string; // YYYY-MM-DD, exactly as the admin entered it
  ageDays: number; // now (civil) − observedOn; never assumed-fresh
  stale: boolean;
  comparabilityScore: number;
  comparabilityBucket: ComparabilityBucket;
}

export interface MarketPulsePriceStats {
  currency: string;
  minMinor: number;
  medianMinor: number;
  maxMinor: number;
  sampleSize: number;
}

export interface MarketPulse {
  status: "insufficient" | "ok";
  /** enabled competitors */
  activeTrackedCount: number;
  /** enabled AND (pinned OR score ≥ threshold) */
  includedCount: number;
  /** of the included, how many have at least one logged observation */
  withObservationCount: number;
  /** only set when status === "ok": range/median for the largest single-currency group */
  priceStats: MarketPulsePriceStats | null;
  /** observation counts in currencies OTHER than priceStats.currency (never combined) */
  otherCurrencyCounts: Record<string, number>;
  /** every included observation used, most-recent first (or [] when insufficient) */
  observations: MarketPulseObservation[];
  freshestAgeDays: number | null;
  stalestAgeDays: number | null;
  /** always set — a plain sentence describing the state, honest about gaps */
  message: string;
}
