import {
  CONFIDENCE_HIGH,
  CONFIDENCE_MEDIUM,
  REC_PRICE_CEIL_MULT,
  REC_PRICE_FLOOR_MULT,
  REVENUE_WINDOW_DAYS,
} from "./config";
import type { RecommendationDraft } from "./types";

const dayIndex = (iso: string): number => Math.floor(Date.parse(`${iso}T00:00:00Z`) / 86_400_000);

/** Every finite number reachable in `signals`, plus its minor<->major variants. */
function numericUniverse(signals: unknown): Set<number> {
  const set = new Set<number>();
  const add = (n: number) => {
    if (!Number.isFinite(n)) return;
    set.add(n);
    set.add(Math.round(n));
    set.add(Math.abs(n));
    set.add(n / 100); // minor -> major
    set.add(Math.round(n / 100));
    set.add(n * 100); // major -> minor
  };
  const walk = (v: unknown): void => {
    if (typeof v === "number") add(v);
    else if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === "object") Object.values(v as Record<string, unknown>).forEach(walk);
  };
  walk(signals);
  return set;
}

/** Numbers a human-readable reason string asserts as fact. */
function assertedNumbers(reason: string): number[] {
  const out: number[] = [];
  // currency amounts: $95, $83.60, ₾120
  for (const m of reason.matchAll(/[$€£₾]\s?(\d[\d,]*(?:\.\d+)?)/g)) out.push(Number(m[1]!.replace(/,/g, "")));
  // percentages: 16%, 25%
  for (const m of reason.matchAll(/(\d+(?:\.\d+)?)\s?%/g)) out.push(Number(m[1]));
  // signed room-night counts: +12 room-nights, -3 room-nights, 2-night
  for (const m of reason.matchAll(/([+\-−]?\d+)\s?(?:room-night|night)/g)) {
    out.push(Number(m[1]!.replace("−", "-")));
  }
  return out;
}

/**
 * Gate a draft before persistence. A recommendation must never claim a price,
 * date or number that isn't traceable to `signals`. Returns the violations; an
 * empty array means the draft is safe to persist.
 */
export function validateRecommendationDraft(draft: RecommendationDraft): { ok: boolean; violations: string[] } {
  const v: string[] = [];

  // ── dates within the scored window, and a sane span ──
  if (draft.stayDateEnd <= draft.stayDateStart) v.push("stayDateEnd is not after stayDateStart");
  const span = dayIndex(draft.stayDateStart);
  const spanEnd = dayIndex(draft.stayDateEnd);
  const startSig = draft.signals as Record<string, unknown>;
  if (spanEnd - span > REVENUE_WINDOW_DAYS) v.push(`span exceeds the ${REVENUE_WINDOW_DAYS}-day revenue window`);

  // ── current price consistency with the evidence ──
  const sigCurrent = startSig.currentAmountMinor;
  if ((draft.currentAmountMinor ?? null) !== (typeof sigCurrent === "number" ? sigCurrent : null)) {
    v.push("currentAmountMinor does not match signals.currentAmountMinor");
  }

  // ── platform + currency must accompany any stated price (never a bare number) ──
  const hasAmount =
    draft.currentAmountMinor != null || draft.recommendedMinMinor != null || draft.recommendedMaxMinor != null;
  if (hasAmount && draft.platform == null) v.push("a recommendation that states a price must name its platform");
  if (hasAmount && draft.currency == null) v.push("a recommendation that states a price must carry its currency");
  if (draft.currency != null && draft.platform == null) v.push("currency is set without a platform");
  if (draft.platform != null && draft.currency == null && hasAmount) v.push("platform is set without a currency");
  if ((startSig.platform ?? null) !== (draft.platform ?? null)) v.push("platform does not match signals.platform");
  if ((startSig.currency ?? null) !== (draft.currency ?? null)) v.push("currency does not match signals.currency");

  // ── recommended range sanity + direction ──
  const { recommendedMinMinor: lo, recommendedMaxMinor: hi, currentAmountMinor: cur, kind } = draft;
  if (lo != null || hi != null) {
    if (lo == null || hi == null) v.push("recommended range half-set (min or max missing)");
    else {
      if (cur == null) v.push("recommended range set without a current price");
      if (lo > hi) v.push("recommendedMinMinor > recommendedMaxMinor");
      if (cur != null) {
        if (lo < cur * REC_PRICE_FLOOR_MULT || hi > cur * REC_PRICE_CEIL_MULT) {
          v.push(`recommended range outside the ±${Math.round((1 - REC_PRICE_FLOOR_MULT) * 100)}% sanity band around the current price`);
        }
        if (kind === "INCREASE_PRICE" && lo <= cur) v.push("INCREASE_PRICE but recommended min is not above the current price");
        if (kind === "DECREASE_PRICE" && hi >= cur) v.push("DECREASE_PRICE but recommended max is not below the current price");
      }
    }
    if (draft.estimateUnavailableReason) v.push("both a recommended range and an estimateUnavailableReason are set");
  } else if (kind !== "INVESTIGATE" && kind !== "HOLD" && !draft.estimateUnavailableReason) {
    v.push("no recommended range and no estimateUnavailableReason");
  }

  // ── confidence ──
  if (draft.confidenceScore < 0 || draft.confidenceScore > 1) v.push("confidenceScore out of [0,1]");
  const wantBucket =
    draft.confidenceScore >= CONFIDENCE_HIGH ? "HIGH" : draft.confidenceScore >= CONFIDENCE_MEDIUM ? "MEDIUM" : "LOW";
  if (draft.confidence !== wantBucket) v.push(`confidence bucket ${draft.confidence} does not match score ${draft.confidenceScore}`);

  // ── impact ──
  if (draft.impactMinMinor != null && draft.impactMaxMinor != null && draft.impactMinMinor > draft.impactMaxMinor) {
    v.push("impactMinMinor > impactMaxMinor");
  }
  if (!draft.impactDisclaimer || draft.impactDisclaimer.trim().length === 0) v.push("missing impactDisclaimer");

  // ── traceability: every number a reason asserts must be present in signals ──
  const universe = numericUniverse(draft.signals);
  for (const reason of draft.reasons) {
    for (const n of assertedNumbers(reason)) {
      if (!universe.has(n) && !universe.has(Math.abs(n)) && !universe.has(n * 100) && !universe.has(n / 100)) {
        v.push(`reason references a value not traceable to signals: ${n} — "${reason.slice(0, 80)}"`);
      }
    }
  }

  return { ok: v.length === 0, violations: v };
}
