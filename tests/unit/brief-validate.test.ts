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
      roomName: "Room 2",
      dateLabel: "14 Sep",
      stayDateStart: "2026-09-14",
      stayDateEnd: "2026-09-15",
      currentPrice: "$90",
      recommendedRange: "$72–$81",
      confidence: "HIGH",
      confidenceScore: 0.79,
      reasons: ["a 1-night gap"],
    },
  ],
  deferred: [{ detector: "underpriced_vs_market", reason: "insufficient data" }],
};

const good: BriefOutput = {
  headline: "Outbound sync is paused — approved price changes are entered by hand in the Airbnb/Booking.com extranets.",
  topActions: [{ text: "Reduce Room 2 for 14 Sep to $72–$81 (now $90).", recommendationId: "rec_1" }],
  opportunitySummary: "One orphan night on Room 2. Next-30-day occupancy 32%. No market comparison yet.",
  freshnessNote: "9 days of snapshot history; occupancy from snapshot.",
};

describe("validateBriefOutput", () => {
  it("accepts an output whose every number / id traces to the context", () => {
    expect(validateBriefOutput(good, ctx)).toEqual({ ok: true, violations: [] });
  });

  it("rejects a hallucinated price", () => {
    const bad = { ...good, opportunitySummary: "Set the rate to $250 for peak season." };
    const r = validateBriefOutput(bad, ctx);
    expect(r.ok).toBe(false);
    expect(r.violations.join(" ")).toMatch(/unverified amount: \$250/);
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
