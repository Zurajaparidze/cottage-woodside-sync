export type SnapshotState = "OCCUPIED" | "AVAILABLE" | "BLOCKED";
export type OpportunityDetector =
  | "weak_demand"
  | "orphan_night"
  | "last_minute"
  | "strong_own_pace"
  | "price_inconsistency";
export type RecommendationKind = "INCREASE_PRICE" | "DECREASE_PRICE" | "HOLD" | "INVESTIGATE";
export type Confidence = "HIGH" | "MEDIUM" | "LOW";

/** One (room, night) feature record over the revenue window. */
export interface StayFeature {
  roomId: string;
  roomName: string;
  stayDate: string; // YYYY-MM-DD
  dow: number; // 1 = Mon .. 7 = Sun
  isWeekend: boolean;
  daysToCheckIn: number; // stayDate - today (>= 0)
  state: SnapshotState;
  currentAmountMinor: number | null;
  priceSource: "override" | "base" | null;
  isOrphanNight: boolean;
}

/** Property-level context shared by every detector — all pre-computed, no re-derivation. */
export interface RevenueContext {
  today: string;
  timezone: string;
  currency: string;
  outboundSyncPaused: boolean;
  occupancyPct: { d30: number; d60: number; d90: number };
  occupancySource: "snapshot" | "live";
  paceInsufficientHistory: boolean;
  paceNet: { d7: number | null; d14: number | null; d30: number | null };
  snapshotHistoryDays: number;
  quality: {
    hasAnySnapshot: boolean;
    stale: boolean;
    bothPlatformsCovered: boolean;
  };
}

export interface Opportunity {
  detector: OpportunityDetector;
  kind: Exclude<RecommendationKind, "HOLD">;
  roomId: string | null;
  roomName: string | null;
  stayDateStart: string;
  stayDateEnd: string; // exclusive
  /** 0..1 — how far past its threshold the triggering signal is */
  magnitude: number;
  /** raw numbers used to decide this — every number quoted in `reasonParts` is here */
  evidence: Record<string, number | string | boolean>;
  reasonParts: string[];
}

export interface RecommendationDraft {
  fingerprint: string;
  detector: OpportunityDetector;
  kind: RecommendationKind;
  roomId: string | null;
  roomName: string | null;
  stayDateStart: string;
  stayDateEnd: string;
  currentAmountMinor: number | null;
  recommendedMinMinor: number | null;
  recommendedMaxMinor: number | null;
  estimateUnavailableReason: string | null;
  confidence: Confidence;
  confidenceScore: number;
  signals: Record<string, unknown>;
  reasons: string[];
  impactMinMinor: number | null;
  impactMaxMinor: number | null;
  impactDisclaimer: string;
  expiresAt: Date;
}

export interface DeferredDetector {
  detector: string;
  reason: string;
}

export interface RevenueEngineResult {
  ranAt: string;
  windowDays: number;
  featuresCount: number;
  opportunities: number;
  created: number;
  updated: number;
  expired: number;
  rejected: { fingerprint: string; detector: string; violations: string[] }[];
  /** detectors that need data this phase does not have — reported, never silently missing */
  deferred: DeferredDetector[];
  /** detectors that could run but were limited this pass (e.g. thin pace history) */
  limited: DeferredDetector[];
}
