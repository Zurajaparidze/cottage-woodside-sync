import { afterAll, beforeEach, describe, expect, it } from "vitest";
import type { PrismaClient } from "@prisma/client";
import { runFeedSync } from "@/domain/ingest/runFeedSync";
import { finalizeCanonical } from "@/domain/canonical/finalize";
import { captureSnapshot } from "@/domain/analytics/snapshot";
import { runRevenueEngine } from "@/domain/revenue/engine";
import { buildRevenueOverview } from "@/domain/revenue/overview";
import { boundFixtureFetch, hasTestDb, okBody, plusDays, resetDb, seedTopology, testPrisma } from "./helpers";

const cal = (...ve: string[]) => ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//x//EN", ...ve, "END:VCALENDAR"].join("\n");
const compact = (iso: string) => iso.replace(/-/g, "");
const ve = (uid: string, s: string, e: string) =>
  ["BEGIN:VEVENT", `UID:${uid}`, `DTSTART;VALUE=DATE:${compact(s)}`, `DTEND;VALUE=DATE:${compact(e)}`, "SUMMARY:Reserved", "END:VEVENT"].join("\n");

describe.skipIf(!hasTestDb)("buildRevenueOverview read-model (integration)", () => {
  let prisma: PrismaClient;
  const now = () => new Date(`${plusDays(0)}T03:00:00Z`);
  beforeEach(async () => {
    prisma = testPrisma();
    await resetDb(prisma);
  });
  afterAll(async () => {
    await prisma?.$disconnect();
  });

  const ingest = (listingId: string, body: string) =>
    runFeedSync(listingId, null, { prisma, fetchImpl: boundFixtureFetch(okBody(body)) }).then((s) => s.dirtyRoomIds);

  it("live fallback: renders a heatmap + empty recommendation list before the engine has run", async () => {
    await seedTopology(prisma);
    const ov = await buildRevenueOverview(prisma, { now: now() });
    expect(ov.currency).toBe("USD");
    expect(ov.airbnbCurrency).toBe("USD");
    expect(ov.bookingCurrency).toBe("GEL");
    expect(ov.outboundSyncPaused).toBe(false); // seedTopology enables outbound
    expect(ov.heatmap.length).toBe(60);
    expect(ov.recommendations).toEqual([]);
    expect(ov.openCount).toBe(0);
    // no prices anywhere -> every day is "insufficient"
    expect(ov.heatmap.every((d) => d.cell === "insufficient")).toBe(true);
    expect(ov.deferred.map((d) => d.detector).sort()).toEqual(["high_market_demand", "underpriced_vs_market"]);
  });

  it("colours days from open recommendations and lists them with per-channel labels", async () => {
    const { listingIds, roomIds } = await seedTopology(prisma);
    for (const id of Object.values(roomIds)) {
      await prisma.roomPrice.create({ data: { roomId: id, platform: "AIRBNB", currency: "USD", amountMinor: 9000 } });
    }
    // orphan night on room 2 around day 12
    const d = await ingest(listingIds["abnb-2"]!, cal(ve("g1@a", plusDays(10), plusDays(12)), ve("g2@a", plusDays(13), plusDays(15))));
    await finalizeCanonical(prisma, d);
    await captureSnapshot(prisma, { trigger: "MANUAL", captureDate: plusDays(0), now: new Date(`${plusDays(0)}T02:00:00Z`) });
    await runRevenueEngine(prisma, { now: now() });

    const ov = await buildRevenueOverview(prisma, { now: now() });
    expect(ov.openCount).toBeGreaterThan(0);

    const first = ov.recommendations[0]!;
    expect(first.platform).toBe("AIRBNB");
    expect(first.currency).toBe("USD");
    expect(first.currentLabel).toBe("$90 on Airbnb");
    expect(first.recommendedLabel).toMatch(/^\$\d+–\$\d+ on Airbnb$/);
    expect(first.impactLabel === null || /^up to \$\d.* on Airbnb$/.test(first.impactLabel)).toBe(true);
    expect(first.impactDisclaimer.length).toBeGreaterThan(0);

    // the orphan night's cell is a "reduce"; a priced-but-unflagged available day is "hold"
    const orphanDay = ov.heatmap.find((h) => h.date === plusDays(12));
    expect(orphanDay?.cell).toBe("reduce");
    const laterDay = ov.heatmap.find((h) => h.date === plusDays(55));
    expect(laterDay?.cell).toBe("hold"); // priced + available, no rec
    // per-room detail carries the per-channel price chip + rec pointer
    const room2Cell = orphanDay!.rooms.find((r) => r.roomId === roomIds["room-2"]);
    expect(room2Cell?.platformPrices.find((p) => p.platform === "AIRBNB")?.amountMinor).toBe(9000);
    expect(room2Cell?.platformPrices.find((p) => p.platform === "AIRBNB")?.label).toBe("$90");
    expect(room2Cell?.platformPrices.find((p) => p.platform === "BOOKING")).toBeUndefined(); // no Booking price set
    expect(room2Cell?.recommendations[0]?.kind).toBe("DECREASE_PRICE");
    expect(room2Cell?.recommendations[0]?.platform).toBe("AIRBNB");
  });

  it("only PENDING, non-expired recommendations appear in the open list", async () => {
    const { roomIds } = await seedTopology(prisma);
    const base = {
      detector: "orphan_night",
      kind: "DECREASE_PRICE" as const,
      roomId: roomIds["room-1"]!,
      roomName: "Room 1",
      stayDateStart: new Date(`${plusDays(14)}T00:00:00Z`),
      stayDateEnd: new Date(`${plusDays(15)}T00:00:00Z`),
      confidence: "HIGH" as const,
      confidenceScore: 0.8,
      signals: {},
      reasons: ["x"],
      impactDisclaimer: "rough",
    };
    const t = now().getTime();
    await prisma.recommendation.create({ data: { ...base, fingerprint: "a", status: "PENDING", expiresAt: new Date(t + 3_600_000) } });
    await prisma.recommendation.create({ data: { ...base, fingerprint: "b", status: "APPROVED", expiresAt: new Date(t + 3_600_000) } });
    await prisma.recommendation.create({ data: { ...base, fingerprint: "c", status: "PENDING", expiresAt: new Date(t - 3_600_000) } });

    const ov = await buildRevenueOverview(prisma, { now: now() });
    expect(ov.openCount).toBe(1);
    expect(ov.recommendations).toHaveLength(1);
    expect(ov.recommendations[0]!.status).toBe("PENDING");
  });
});
