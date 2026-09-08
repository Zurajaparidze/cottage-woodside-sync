import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PrismaClient } from "@prisma/client";
import { NextRequest } from "next/server";
import { hasTestDb, resetDb, seedTopology, testPrisma } from "./helpers";

vi.mock("@/lib/session", () => ({
  requireApiUser: async () => ({ userId: "admin-1" }),
  isAuthFailure: () => false,
  getSession: async () => ({ userId: "admin-1", email: "admin@woodside.test" }),
}));

const req = (url: string, method: string, body?: unknown) =>
  new NextRequest(`http://localhost${url}`, {
    method,
    headers: { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

describe.skipIf(!hasTestDb)("competitor catalog API (integration)", () => {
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

  async function create(body: Record<string, unknown>): Promise<string> {
    const { POST } = await import("@/app/api/competitors/route");
    const res = await POST(req("/api/competitors", "POST", body));
    expect(res.status).toBe(201);
    return (await res.json()).competitor.id as string;
  }
  async function list() {
    const { GET } = await import("@/app/api/competitors/route");
    return (await (await GET()).json()).competitors as Array<Record<string, unknown>>;
  }

  it("creates a competitor and returns it with a computed comparability breakdown", async () => {
    const id = await create({
      name: "Pine Ridge Chalet",
      propertyType: "cabin",
      distanceKm: 3,
      bedrooms: 4,
      capacity: 10,
      amenities: ["mountain_view", "fireplace", "parking"],
      priceSegment: "MID",
    });
    const rows = await list();
    const c = rows.find((r) => r.id === id)!;
    expect(c.name).toBe("Pine Ridge Chalet");
    const cmp = c.comparability as { score: number; bucket: string; components: Record<string, unknown>; included: boolean };
    expect(cmp.score).toBeGreaterThan(0);
    expect(cmp.score).toBeLessThanOrEqual(1);
    expect(Object.keys(cmp.components).sort()).toEqual(
      ["amenityOverlap", "capacity", "location", "manualPriority", "propertyType", "ratingSignal", "segmentAlignment"].sort(),
    );
    expect(cmp.included).toBe(true);
  });

  it("rejects a blank name and a bad source URL with a readable string error", async () => {
    const { POST } = await import("@/app/api/competitors/route");
    const a = await POST(req("/api/competitors", "POST", { name: "" }));
    expect(a.status).toBe(400);
    expect(typeof (await a.json()).error).toBe("string");
    const b = await POST(req("/api/competitors", "POST", { name: "X", sourceUrl: "not-a-url" }));
    expect(b.status).toBe(400);
  });

  it("disable and pin are togglable via PATCH and never delete the row", async () => {
    const id = await create({ name: "Cliffside Cabin", distanceKm: 200, propertyType: "hostel", amenities: [], priceSegment: "BUDGET" });
    const { PATCH } = await import("@/app/api/competitors/[id]/route");

    // low score -> not counted
    let c = (await list()).find((r) => r.id === id)!;
    expect((c.comparability as { included: boolean }).included).toBe(false);

    // pin -> counted regardless of score
    await PATCH(req(`/api/competitors/${id}`, "PATCH", { pinned: true }), { params: Promise.resolve({ id }) });
    c = (await list()).find((r) => r.id === id)!;
    expect((c.comparability as { included: boolean }).included).toBe(true);

    // disable -> not counted even though pinned; still present
    await PATCH(req(`/api/competitors/${id}`, "PATCH", { enabled: false }), { params: Promise.resolve({ id }) });
    c = (await list()).find((r) => r.id === id)!;
    expect(c.enabled).toBe(false);
    expect((c.comparability as { included: boolean }).included).toBe(false);
    expect(await prisma.competitor.count({ where: { id } })).toBe(1);
  });

  it("logging an observed price APPENDS a new snapshot each time — history accumulates, nothing is overwritten", async () => {
    const id = await create({ name: "Fern Hollow Lodge" });
    const { POST } = await import("@/app/api/competitors/[id]/observations/route");

    await POST(req(`/api/competitors/${id}/observations`, "POST", { amountMinor: 24000, currency: "gel", observedOn: "2026-08-01" }), { params: Promise.resolve({ id }) });
    await POST(req(`/api/competitors/${id}/observations`, "POST", { amountMinor: 26000, currency: "GEL", observedOn: "2026-08-20" }), { params: Promise.resolve({ id }) });
    await POST(req(`/api/competitors/${id}/observations`, "POST", { amountMinor: 25000, currency: "GEL", observedOn: "2026-09-05" }), { params: Promise.resolve({ id }) });

    expect(await prisma.competitorPriceObservation.count({ where: { competitorId: id } })).toBe(3);

    const c = (await list()).find((r) => r.id === id)!;
    expect(c.observationCount).toBe(3);
    // latest = most recent observedOn (2026-09-05), currency normalised to upper-case
    expect(c.latestObservation).toMatchObject({ amountMinor: 25000, currency: "GEL", observedOn: "2026-09-05" });
    // full history returned, newest first
    expect((c.observations as Array<{ observedOn: string }>).map((o) => o.observedOn)).toEqual([
      "2026-09-05",
      "2026-08-20",
      "2026-08-01",
    ]);
  });

  it("rejects a zero / future / non-numeric observed price", async () => {
    const id = await create({ name: "Ridgeline Retreat" });
    const { POST } = await import("@/app/api/competitors/[id]/observations/route");
    const future = new Date(Date.now() + 7 * 86_400_000).toISOString().slice(0, 10);

    for (const bad of [
      { amountMinor: 0, currency: "GEL", observedOn: "2026-09-01" },
      { amountMinor: 20000, currency: "GEL", observedOn: future },
      { amountMinor: 20000, currency: "GEL", observedOn: "not-a-date" },
    ]) {
      const res = await POST(req(`/api/competitors/${id}/observations`, "POST", bad), { params: Promise.resolve({ id }) });
      expect(res.status).toBe(400);
    }
    expect(await prisma.competitorPriceObservation.count({ where: { competitorId: id } })).toBe(0);
  });

  it("DELETE hard-removes a competitor and cascades its observations", async () => {
    const id = await create({ name: "Mistake Manor" });
    const { POST } = await import("@/app/api/competitors/[id]/observations/route");
    await POST(req(`/api/competitors/${id}/observations`, "POST", { amountMinor: 20000, currency: "GEL", observedOn: "2026-09-01" }), { params: Promise.resolve({ id }) });
    const { DELETE } = await import("@/app/api/competitors/[id]/route");
    await DELETE(req(`/api/competitors/${id}`, "DELETE"), { params: Promise.resolve({ id }) });
    expect(await prisma.competitor.count({ where: { id } })).toBe(0);
    expect(await prisma.competitorPriceObservation.count({ where: { competitorId: id } })).toBe(0);
  });
});
