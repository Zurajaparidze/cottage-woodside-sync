import { describe, expect, it } from "vitest";
import { scoreComparability } from "@/domain/market/scoring";
import { COMPARABILITY_WEIGHTS, INCLUDE_THRESHOLD, SCORE_MODERATE, SCORE_STRONG } from "@/domain/market/config";
import type { ScorableCompetitor } from "@/domain/market/types";

// A near-identical property to Cottage Woodside (cabin, 5bd, sleeps 12, MID).
function twin(over: Partial<ScorableCompetitor> = {}): ScorableCompetitor {
  return {
    distanceKm: 0,
    propertyType: "cabin",
    bedrooms: 5,
    capacity: 12,
    amenities: ["mountain_view", "fireplace", "balcony", "forest_setting", "hiking_trailhead", "parking", "full_kitchen"],
    rating: 4.8,
    reviewCount: 120,
    priceSegment: "MID",
    manualPriority: 0,
    enabled: true,
    pinned: false,
    ...over,
  };
}

describe("scoreComparability", () => {
  it("a near-identical property scores STRONG and is counted", () => {
    const r = scoreComparability(twin());
    expect(r.score).toBeGreaterThanOrEqual(SCORE_STRONG);
    expect(r.bucket).toBe("STRONG");
    expect(r.included).toBe(true);
    expect(r.includeReason).toMatch(/≥ .* threshold/);
  });

  it("a very different property scores WEAK and is not counted", () => {
    const r = scoreComparability(
      twin({
        distanceKm: 90, // beyond MAX_RELEVANT_KM
        propertyType: "city apartment",
        bedrooms: 1,
        capacity: 2,
        amenities: ["wifi"],
        rating: null,
        reviewCount: null,
        priceSegment: "BUDGET",
      }),
    );
    expect(r.score).toBeLessThan(SCORE_MODERATE);
    expect(r.bucket).toBe("WEAK");
    expect(r.included).toBe(false);
    expect(r.includeReason).toMatch(/below the .* threshold/);
  });

  it("component breakdown: values are 0..1, contributions equal value*weight and sum to the score", () => {
    const r = scoreComparability(twin({ distanceKm: 10, priceSegment: "PREMIUM", manualPriority: 1 }));
    let sum = 0;
    for (const [key, c] of Object.entries(r.components)) {
      expect(c.value).toBeGreaterThanOrEqual(0);
      expect(c.value).toBeLessThanOrEqual(1);
      expect(c.weight).toBe(COMPARABILITY_WEIGHTS[key as keyof typeof COMPARABILITY_WEIGHTS]);
      expect(c.contribution).toBeCloseTo(Math.round(c.value * c.weight * 100) / 100, 5);
      expect(c.note.length).toBeGreaterThan(0);
      sum += c.value * c.weight;
    }
    expect(r.score).toBeCloseTo(Math.round(sum * 100) / 100, 5);
  });

  it("specific components: exact location / type / segment give full marks, adjacent segment gives 0.5", () => {
    const r = scoreComparability(twin({ distanceKm: 0, propertyType: "Cabin", priceSegment: "MID" }));
    expect(r.components.location.value).toBe(1);
    expect(r.components.propertyType.value).toBe(1); // case-insensitive
    expect(r.components.segmentAlignment.value).toBe(1);

    const adj = scoreComparability(twin({ priceSegment: "PREMIUM" })); // MID <-> PREMIUM = adjacent
    expect(adj.components.segmentAlignment.value).toBe(0.5);

    const opp = scoreComparability(twin({ priceSegment: "BUDGET" })); // MID self, comp BUDGET = adjacent too
    expect(opp.components.segmentAlignment.value).toBe(0.5);
  });

  it("unknown inputs fall back to documented neutral values, never fabricated", () => {
    const r = scoreComparability(
      twin({ distanceKm: null, propertyType: null, bedrooms: null, capacity: null, amenities: [], rating: null, reviewCount: null, priceSegment: null }),
    );
    expect(r.components.location.value).toBe(0.4); // LOCATION_UNKNOWN
    expect(r.components.propertyType.value).toBe(0.5);
    expect(r.components.capacity.value).toBe(0.5);
    expect(r.components.amenityOverlap.value).toBe(0); // no amenities => zero, not neutral
    expect(r.components.ratingSignal.value).toBe(0); // no rating evidence => zero
    expect(r.components.segmentAlignment.value).toBe(0.5);
    expect(r.components.manualPriority.value).toBe(0.5); // manualPriority 0 -> 0.5
  });

  it("amenityOverlap is a Jaccard ratio of shared / union tags (rounded to 2dp for display)", () => {
    // comp shares 3 of self's 7; comp has 1 extra => union = 8, intersection = 3 => 0.375 -> 0.38
    const r = scoreComparability(twin({ amenities: ["mountain_view", "fireplace", "parking", "sauna"] }));
    expect(r.components.amenityOverlap.value).toBe(0.38);
    // full overlap => 1, disjoint => 0
    expect(scoreComparability(twin()).components.amenityOverlap.value).toBe(1);
    expect(scoreComparability(twin({ amenities: ["helipad"] })).components.amenityOverlap.value).toBe(0);
  });

  it("manualPriority nudges the score up and down within [0,1]", () => {
    const base = scoreComparability(twin({ manualPriority: 0 })).score;
    const up = scoreComparability(twin({ manualPriority: 2 })).score;
    const down = scoreComparability(twin({ manualPriority: -2 })).score;
    expect(up).toBeGreaterThan(base);
    expect(down).toBeLessThan(base);
    expect(scoreComparability(twin({ manualPriority: 2 })).components.manualPriority.value).toBe(1);
    expect(scoreComparability(twin({ manualPriority: -2 })).components.manualPriority.value).toBe(0);
  });

  it("override: a pinned low-scoring competitor is still counted", () => {
    const weak = twin({ distanceKm: 200, propertyType: "hostel", bedrooms: 1, capacity: 1, amenities: [], rating: null, reviewCount: null, priceSegment: "BUDGET" });
    const unpinned = scoreComparability({ ...weak, pinned: false });
    const pinned = scoreComparability({ ...weak, pinned: true });
    expect(unpinned.included).toBe(false);
    expect(pinned.included).toBe(true);
    expect(pinned.score).toBe(unpinned.score); // pinning does not change the score, only inclusion
    expect(pinned.includeReason).toMatch(/pinned by admin/);
  });

  it("disable: a disabled competitor is never counted, even if pinned or high-scoring", () => {
    const r = scoreComparability(twin({ enabled: false, pinned: true }));
    expect(r.included).toBe(false);
    expect(r.includeReason).toMatch(/disabled by admin/);
    expect(r.score).toBeGreaterThan(INCLUDE_THRESHOLD); // still scored, just not counted
  });
});
