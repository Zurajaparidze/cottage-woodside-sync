import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import type { PrismaClient } from "@prisma/client";
import { buildMarketPulse } from "@/domain/market/pulse";
import { MIN_COMPARABLES_FOR_PULSE } from "@/domain/market/config";
import { hasTestDb, resetDb, seedTopology, testPrisma } from "./helpers";

const D = (iso: string) => new Date(`${iso}T00:00:00Z`);
// fixed "now" so ageDays are deterministic (Asia/Tbilisi civil date = 2026-09-20)
const NOW = new Date("2026-09-20T06:00:00Z");

describe.skipIf(!hasTestDb)("buildMarketPulse (integration)", () => {
  let prisma: PrismaClient;
  beforeEach(async () => {
    prisma = testPrisma();
    await resetDb(prisma);
    await seedTopology(prisma);
  });
  afterEach(async () => {
    await prisma.$disconnect();
  });
  afterAll(async () => {
    await prisma?.$disconnect();
  });

  /** A comparable-to-Cottage-Woodside competitor (scores STRONG, so counted without pinning). */
  async function comparable(name: string, over: Record<string, unknown> = {}) {
    return prisma.competitor.create({
      data: {
        name,
        propertyType: "cabin",
        distanceKm: 4,
        bedrooms: 5,
        capacity: 12,
        amenities: ["mountain_view", "fireplace", "balcony", "forest_setting", "hiking_trailhead", "parking", "full_kitchen"],
        priceSegment: "MID",
        rating: 4.7,
        reviewCount: 80,
        ...over,
      },
    });
  }
  const observe = (competitorId: string, amountMinor: number, currency: string, observedOn: string) =>
    prisma.competitorPriceObservation.create({ data: { competitorId, amountMinor, currency, observedOn: D(observedOn) } });

  it("no competitors -> insufficient, 'add comparable properties' prompt", async () => {
    const p = await buildMarketPulse(prisma, { now: NOW });
    expect(p.status).toBe("insufficient");
    expect(p.activeTrackedCount).toBe(0);
    expect(p.priceStats).toBeNull();
    expect(p.observations).toEqual([]);
    expect(p.message).toMatch(/Add comparable properties/i);
  });

  it("one comparable with a price -> still insufficient, message states the gap honestly", async () => {
    const c = await comparable("Pine Ridge Chalet");
    await observe(c.id, 28000, "GEL", "2026-09-10");
    const p = await buildMarketPulse(prisma, { now: NOW });
    expect(p.status).toBe("insufficient");
    expect(p.includedCount).toBe(1);
    expect(p.withObservationCount).toBe(1);
    expect(p.priceStats).toBeNull();
    expect(p.message).toMatch(new RegExp(`log an observed price for at least ${MIN_COMPARABLES_FOR_PULSE - 1} more`));
  });

  it("competitors tracked but none score as comparable -> insufficient with that reason", async () => {
    await prisma.competitor.create({ data: { name: "City Flat", propertyType: "apartment", distanceKm: 300, capacity: 2, amenities: [], priceSegment: "BUDGET" } });
    const p = await buildMarketPulse(prisma, { now: NOW });
    expect(p.status).toBe("insufficient");
    expect(p.activeTrackedCount).toBe(1);
    expect(p.includedCount).toBe(0);
    expect(p.message).toMatch(/none score as comparable/i);
  });

  it("three comparables with same-currency prices -> ok: real range/median + freshness from actual observed dates", async () => {
    const a = await comparable("Pine Ridge Chalet");
    const b = await comparable("Fern Hollow Lodge");
    const c = await comparable("Cedar Peak Cabin");
    await observe(a.id, 24000, "GEL", "2026-09-18"); // 2d old
    await observe(b.id, 32000, "GEL", "2026-09-01"); // 19d old
    await observe(c.id, 28000, "GEL", "2026-08-25"); // 26d old -> stale

    const p = await buildMarketPulse(prisma, { now: NOW });
    expect(p.status).toBe("ok");
    expect(p.priceStats).toMatchObject({ currency: "GEL", minMinor: 24000, medianMinor: 28000, maxMinor: 32000, sampleSize: 3 });
    expect(p.otherCurrencyCounts).toEqual({});
    expect(p.freshestAgeDays).toBe(2);
    expect(p.stalestAgeDays).toBe(26);
    // observations, newest first, each carrying the exact observed date (no interpolation)
    expect(p.observations.map((o) => o.observedOn)).toEqual(["2026-09-18", "2026-09-01", "2026-08-25"]);
    expect(p.observations.find((o) => o.observedOn === "2026-08-25")!.stale).toBe(true);
    expect(p.observations.find((o) => o.observedOn === "2026-09-18")!.stale).toBe(false);
    expect(p.message).toMatch(/median 280/);
  });

  it("mixed currencies are never combined — stats are for the largest single-currency group only", async () => {
    const a = await comparable("A");
    const b = await comparable("B");
    const c = await comparable("C");
    const d = await comparable("D");
    await observe(a.id, 24000, "GEL", "2026-09-15");
    await observe(b.id, 30000, "GEL", "2026-09-14");
    await observe(c.id, 28000, "GEL", "2026-09-13");
    await observe(d.id, 9000, "USD", "2026-09-12"); // different currency

    const p = await buildMarketPulse(prisma, { now: NOW });
    expect(p.status).toBe("ok");
    expect(p.priceStats!.currency).toBe("GEL");
    expect(p.priceStats!.sampleSize).toBe(3); // USD row excluded from the stats
    expect(p.priceStats!.maxMinor).toBe(30000); // 9000 USD never mixed in
    expect(p.otherCurrencyCounts).toEqual({ USD: 1 });
    expect(p.message).toMatch(/1 in USD not combined/);
  });

  it("no single currency reaches the minimum -> insufficient, even with enough total observations", async () => {
    const a = await comparable("A");
    const b = await comparable("B");
    const c = await comparable("C");
    await observe(a.id, 24000, "GEL", "2026-09-15");
    await observe(b.id, 30000, "GEL", "2026-09-14");
    await observe(c.id, 9000, "USD", "2026-09-13");

    const p = await buildMarketPulse(prisma, { now: NOW });
    expect(p.status).toBe("insufficient");
    expect(p.withObservationCount).toBe(3);
    expect(p.message).toMatch(/no single currency has 3/);
  });

  it("a disabled competitor is excluded; a pinned low-scorer with a price is included", async () => {
    const a = await comparable("A");
    const b = await comparable("B");
    const disabled = await comparable("Disabled", { enabled: false });
    const weakPinned = await prisma.competitor.create({
      data: { name: "Weak but pinned", propertyType: "yurt", distanceKm: 150, capacity: 2, amenities: [], priceSegment: "BUDGET", pinned: true },
    });
    await observe(a.id, 24000, "GEL", "2026-09-15");
    await observe(b.id, 30000, "GEL", "2026-09-14");
    await observe(disabled.id, 99000, "GEL", "2026-09-14"); // must NOT affect stats
    await observe(weakPinned.id, 27000, "GEL", "2026-09-13");

    const p = await buildMarketPulse(prisma, { now: NOW });
    expect(p.status).toBe("ok");
    expect(p.activeTrackedCount).toBe(3); // disabled not active
    expect(p.priceStats!.sampleSize).toBe(3); // a, b, weakPinned
    expect(p.priceStats!.maxMinor).toBe(30000); // the disabled 990 never counts
    expect(p.observations.some((o) => o.competitorName === "Weak but pinned")).toBe(true);
    expect(p.observations.some((o) => o.competitorName === "Disabled")).toBe(false);
  });
});
