import { describe, expect, it } from "vitest";
import { validateBriefOutput } from "@/domain/brief/validate";
import type { BriefContext } from "@/domain/brief/context";
import type { BriefOutput } from "@/domain/brief/schema";

const ctx: BriefContext = {
  date: "2026-09-06",
  timezone: "Asia/Tbilisi",
  outboundSyncPaused: true,
  syncHealth: { status: "degraded", okFeeds: 1, totalFeeds: 12 },
  occupancy: {
    d30: { pct: 32, roomNights: 150 },
    d60: { pct: 28, roomNights: 300 },
    d90: { pct: 24, roomNights: 450 },
    source: "snapshot",
  },
  pace: { insufficientHistory: false, historyDays: 9, net7: -4, net14: 2, net30: 11 },
  dataQuality: { stale: false, lastCaptureDate: "2026-09-06", historyDays: 9, coverageAirbnb: true, coverageBooking: false },
  openRecommendationCount: 3,
  topRecommendations: [
    {
      id: "rec_1",
      kind: "DECREASE_PRICE",
      detector: "orphan_night",
      platform: "AIRBNB",
      currency: "USD",
      roomName: "Room 2",
      dateLabel: "14 Sep",
      stayDateStart: "2026-09-14",
      stayDateEnd: "2026-09-15",
      currentPrice: "$90 on Airbnb",
      recommendedRange: "$72–$81 on Airbnb",
      confidence: "HIGH",
      confidenceScore: 0.79,
      reasons: ["a 1-night gap"],
    },
    {
      id: "rec_2",
      kind: "DECREASE_PRICE",
      detector: "orphan_night",
      platform: "BOOKING",
      currency: "GEL",
      roomName: "Room 2",
      dateLabel: "14 Sep",
      stayDateStart: "2026-09-14",
      stayDateEnd: "2026-09-15",
      currentPrice: "₾230 on Booking.com",
      recommendedRange: "₾184–₾207 on Booking.com",
      confidence: "HIGH",
      confidenceScore: 0.78,
      reasons: ["a 1-night gap"],
    },
  ],
  platformCurrencies: { airbnb: "USD", booking: "GEL" },
  deferred: [{ detector: "underpriced_vs_market", reason: "insufficient data" }],
};

const good: BriefOutput = {
  headline: "Outbound sync is paused — approved price changes are entered by hand in the Airbnb/Booking.com extranets.",
  topActions: [{ text: "Reduce Room 2 for 14 Sep to $72–$81 on Airbnb (now $90 on Airbnb).", recommendationId: "rec_1" }],
  opportunitySummary: "One orphan night on Room 2. Next-30-day occupancy 32%. No market comparison yet.",
  freshnessNote: "9 days of snapshot history; occupancy from snapshot.",
};

describe("validateBriefOutput", () => {
  it("accepts an output whose every number / id traces to the context", () => {
    expect(validateBriefOutput(good, ctx)).toEqual({ ok: true, violations: [] });
  });

  it("rejects a hallucinated Airbnb price", () => {
    const bad = { ...good, opportunitySummary: "Set the Airbnb rate to $250 for peak season." };
    const r = validateBriefOutput(bad, ctx);
    expect(r.ok).toBe(false);
    expect(r.violations.join(" ")).toMatch(/unverified Airbnb amount: \$250/);
  });

  it("rejects a bare price with no channel named", () => {
    const bad = { ...good, opportunitySummary: "Drop the rate to $72 for that night." };
    expect(validateBriefOutput(bad, ctx).violations.join(" ")).toMatch(/price with no channel named: \$72/);
  });

  it("rejects an Airbnb amount written with the Booking.com currency symbol (cross-currency conflation)", () => {
    const bad = { ...good, topActions: [{ text: "Reduce Room 2 on Airbnb to ₾72 for 14 Sep.", recommendationId: "rec_1" }] };
    expect(validateBriefOutput(bad, ctx).violations.join(" ")).toMatch(/wrong currency for the channel named/);
  });

  it("accepts a Booking.com price quoted in GEL that traces to a Booking.com recommendation", () => {
    const ok = { ...good, topActions: [{ text: "Reduce Room 2 for 14 Sep to ₾184–₾207 on Booking.com.", recommendationId: "rec_2" }] };
    expect(validateBriefOutput(ok, ctx)).toEqual({ ok: true, violations: [] });
  });

  it("rejects a Booking.com price the evidence does not carry", () => {
    const bad = { ...good, topActions: [{ text: "Reduce Room 2 for 14 Sep to ₾900 on Booking.com.", recommendationId: "rec_2" }] };
    expect(validateBriefOutput(bad, ctx).violations.join(" ")).toMatch(/unverified Booking\.com amount: ₾900/);
  });

  it("rejects a fabricated percentage", () => {
    const bad = { ...good, headline: "Demand is up 45% week over week." };
    expect(validateBriefOutput(bad, ctx).violations.join(" ")).toMatch(/unverified percentage: 45%/);
  });

  it("rejects a topAction referencing an unknown recommendation id", () => {
    const bad = { ...good, topActions: [{ text: "Do the thing", recommendationId: "rec_999" }] };
    expect(validateBriefOutput(bad, ctx).violations.join(" ")).toMatch(/unknown recommendationId "rec_999"/);
  });

  it("rejects a date not covered by any recommendation", () => {
    const bad = { ...good, topActions: [{ text: "Raise price on Sep 25.", recommendationId: null }] };
    expect(validateBriefOutput(bad, ctx).violations.join(" ")).toMatch(/date not covered/);
  });

  it("allows the context date itself and an occupancy percentage from the context", () => {
    const ok = { ...good, freshnessNote: "As of 6 Sep, next-90-day occupancy is 24%." };
    expect(validateBriefOutput(ok, ctx).ok).toBe(true);
  });
});
