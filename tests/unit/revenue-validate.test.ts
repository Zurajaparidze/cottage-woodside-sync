import { describe, expect, it } from "vitest";
import { validateRecommendationDraft } from "@/domain/revenue/validate";
import type { RecommendationDraft } from "@/domain/revenue/types";

/** A well-formed DECREASE draft whose reasons only quote numbers present in signals. */
function baseDraft(over: Partial<RecommendationDraft> = {}): RecommendationDraft {
  return {
    fingerprint: "fp",
    detector: "last_minute",
    kind: "DECREASE_PRICE",
    platform: "AIRBNB",
    currency: "USD",
    roomId: "r1",
    roomName: "Room 1",
    stayDateStart: "2026-09-10",
    stayDateEnd: "2026-09-13",
    currentAmountMinor: 9000,
    recommendedMinMinor: 7700,
    recommendedMaxMinor: 8400,
    estimateUnavailableReason: null,
    confidence: "MEDIUM",
    confidenceScore: 0.6,
    signals: {
      detector: "last_minute",
      platform: "AIRBNB",
      currency: "USD",
      currentAmountMinor: 9000,
      recommendedMinMinor: 7700,
      recommendedMaxMinor: 8400,
      occupancyPct30: 32,
      paceNet7: -4,
      daysToCheckIn: 6,
    },
    reasons: [
      "Room 1: 6 day(s) to check-in and still open.",
      "Next-30-day occupancy is 32%.",
      "7-day booking pace is -4 room-nights.",
      "Suggested Airbnb range: $77–$84 (current $90 on Airbnb).",
    ],
    impactMinMinor: 0,
    impactMaxMinor: 7700,
    impactDisclaimer: "Rough planning figure, not a forecast.",
    expiresAt: new Date("2026-09-12T00:00:00Z"),
    ...over,
  };
}

describe("validateRecommendationDraft", () => {
  it("accepts a well-formed, fully-traceable draft", () => {
    expect(validateRecommendationDraft(baseDraft()).ok).toBe(true);
  });

  it("rejects a reason that quotes a price not present in signals (fabrication)", () => {
    const d = baseDraft({ reasons: [...baseDraft().reasons, "Competitors nearby charge $150 for this date."] });
    const r = validateRecommendationDraft(d);
    expect(r.ok).toBe(false);
    expect(r.violations.join(" ")).toMatch(/not traceable to signals: 150/);
  });

  it("rejects a reason that quotes a fabricated percentage", () => {
    const d = baseDraft({ reasons: [...baseDraft().reasons, "Market demand is up 40% this week."] });
    expect(validateRecommendationDraft(d).ok).toBe(false);
  });

  it("rejects currentAmountMinor that disagrees with signals", () => {
    const d = baseDraft({ currentAmountMinor: 8000 });
    expect(validateRecommendationDraft(d).violations.join(" ")).toMatch(/currentAmountMinor does not match/);
  });

  it("rejects a DECREASE whose recommended max is not below the current price", () => {
    const d = baseDraft({ recommendedMinMinor: 9500, recommendedMaxMinor: 10000, kind: "DECREASE_PRICE" });
    expect(validateRecommendationDraft(d).violations.join(" ")).toMatch(/DECREASE_PRICE but recommended max/);
  });

  it("rejects an INCREASE whose recommended min is not above the current price", () => {
    const d = baseDraft({
      kind: "INCREASE_PRICE",
      detector: "strong_own_pace",
      recommendedMinMinor: 8800,
      recommendedMaxMinor: 9000,
      signals: { ...baseDraft().signals, recommendedMinMinor: 8800, recommendedMaxMinor: 9000 },
      reasons: ["The property's OWN next-30-day occupancy is 32%.", "Suggested range: $88–$90 (current $90)."],
    });
    expect(validateRecommendationDraft(d).violations.join(" ")).toMatch(/INCREASE_PRICE but recommended min/);
  });

  it("rejects min > max", () => {
    const d = baseDraft({ recommendedMinMinor: 8400, recommendedMaxMinor: 7700 });
    expect(validateRecommendationDraft(d).violations.join(" ")).toMatch(/Min.* > .*Max/i);
  });

  it("rejects a recommended range outside the sanity band around the current price", () => {
    const d = baseDraft({
      recommendedMinMinor: 4000,
      recommendedMaxMinor: 4500,
      signals: { ...baseDraft().signals, recommendedMinMinor: 4000, recommendedMaxMinor: 4500 },
      reasons: ["Room 1: 6 day(s) to check-in and still open.", "Suggested range: $40–$45 (current $90)."],
    });
    expect(validateRecommendationDraft(d).violations.join(" ")).toMatch(/sanity band/);
  });

  it("rejects a confidence bucket that does not match the score", () => {
    expect(validateRecommendationDraft(baseDraft({ confidence: "HIGH", confidenceScore: 0.5 })).ok).toBe(false);
  });

  it("rejects a stay span longer than the revenue window", () => {
    const d = baseDraft({ stayDateStart: "2026-01-01", stayDateEnd: "2026-12-31" });
    expect(validateRecommendationDraft(d).violations.join(" ")).toMatch(/revenue window/);
  });

  it("rejects a confidenceScore outside [0,1]", () => {
    expect(validateRecommendationDraft(baseDraft({ confidenceScore: 1.4, confidence: "HIGH" })).ok).toBe(false);
  });

  it("rejects a priced recommendation that does not name its platform", () => {
    const d = baseDraft({ platform: null, signals: { ...baseDraft().signals, platform: null } });
    expect(validateRecommendationDraft(d).violations.join(" ")).toMatch(/must name its platform/);
  });

  it("rejects a priced recommendation that does not carry its currency", () => {
    const d = baseDraft({ currency: null, signals: { ...baseDraft().signals, currency: null } });
    expect(validateRecommendationDraft(d).violations.join(" ")).toMatch(/must carry its currency/);
  });

  it("rejects a draft whose platform / currency disagree with signals", () => {
    expect(validateRecommendationDraft(baseDraft({ platform: "BOOKING" })).violations.join(" ")).toMatch(
      /platform does not match signals/,
    );
    expect(validateRecommendationDraft(baseDraft({ currency: "GEL" })).violations.join(" ")).toMatch(
      /currency does not match signals/,
    );
  });

  it("accepts a 'no price on either platform' prompt (platform + currency both null, no amounts)", () => {
    const d = baseDraft({
      kind: "DECREASE_PRICE",
      platform: null,
      currency: null,
      currentAmountMinor: null,
      recommendedMinMinor: null,
      recommendedMaxMinor: null,
      estimateUnavailableReason:
        "No Airbnb (USD) or Booking.com (GEL) price on record for this room on these dates — set one in Settings › Pricing to get a recommended range.",
      signals: { detector: "last_minute", platform: null, currency: null, currentAmountMinor: null, occupancyPct30: 32, paceNet7: -4 },
      reasons: [
        "Room 1: 6 day(s) to check-in and still open.",
        "Estimate unavailable — No Airbnb (USD) or Booking.com (GEL) price on record for this room on these dates — set one in Settings › Pricing to get a recommended range.",
      ],
    });
    expect(validateRecommendationDraft(d)).toEqual({ ok: true, violations: [] });
  });
});
