import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Prisma, PrismaClient, Recommendation } from "@prisma/client";
import { NextRequest } from "next/server";
import { transitionRecommendation, RecommendationTransitionError, copyInstruction } from "@/domain/revenue/approve";
import { hasTestDb, plusDays, resetDb, seedTopology, testPrisma } from "./helpers";

// The recommendation / price routes are session-guarded; mock the single-admin
// session so the HTTP handlers can be exercised. The 401 path is the same shared
// pattern as every other route and is not re-tested here.
vi.mock("@/lib/session", () => ({
  getSession: async () => ({ userId: "admin-1", email: "admin@woodside.test" }),
  requireApiUser: async () => ({ userId: "admin-1" }),
  isAuthFailure: () => false,
}));

const D = (iso: string) => new Date(`${iso}T00:00:00Z`);

describe.skipIf(!hasTestDb)("recommendation approval workflow (integration)", () => {
  let prisma: PrismaClient;
  let room2: string;
  beforeEach(async () => {
    prisma = testPrisma();
    await resetDb(prisma);
    const { roomIds } = await seedTopology(prisma);
    room2 = roomIds["room-2"]!;
  });
  afterAll(async () => {
    await prisma?.$disconnect();
  });

  async function makeRec(over: Partial<Prisma.RecommendationUncheckedCreateInput> = {}): Promise<Recommendation> {
    return prisma.recommendation.create({
      data: {
        fingerprint: `fp-${Math.random()}`,
        detector: "orphan_night",
        kind: "DECREASE_PRICE",
        status: "PENDING",
        platform: "AIRBNB",
        currency: "USD",
        roomId: room2,
        roomName: "Room 2",
        stayDateStart: D(plusDays(14)),
        stayDateEnd: D(plusDays(15)),
        currentAmountMinor: 9000,
        recommendedMinMinor: 7200,
        recommendedMaxMinor: 8100,
        confidence: "HIGH",
        confidenceScore: 0.79,
        signals: { detector: "orphan_night" },
        reasons: ["a 1-night gap"],
        impactMaxMinor: 7200,
        impactDisclaimer: "rough",
        expiresAt: new Date(Date.now() + 48 * 3_600_000),
        ...over,
      },
    });
  }

  describe("transitionRecommendation (state machine + audit)", () => {
    it("approve: PENDING -> APPROVED, writes an audit row, returns a copyable manual instruction", async () => {
      const rec = await makeRec();
      const { recommendation, instruction } = await transitionRecommendation(prisma, rec.id, "approve", {
        userId: "admin-1",
        email: "admin@woodside.test",
      });
      expect(recommendation.status).toBe("APPROVED");
      expect(instruction).toMatch(/Set Room 2 price .* to \$72–\$81 on Airbnb/);
      expect(instruction).not.toMatch(/₾|Booking\.com/); // an Airbnb instruction never mentions the other channel
      expect(instruction).toMatch(/manually|nothing is pushed automatically/i);
      const audit = await prisma.recommendationAction.findFirstOrThrow({ where: { recommendationId: rec.id } });
      expect(audit).toMatchObject({ kind: "APPROVED", actorUserId: "admin-1", actorEmail: "admin@woodside.test" });
    });

    it("dismiss stores an optional reason; mark_applied only works from APPROVED; reopen returns it to PENDING", async () => {
      const rec = await makeRec();
      await transitionRecommendation(prisma, rec.id, "dismiss", { userId: "admin-1" }, "not worth it");
      expect((await prisma.recommendation.findUniqueOrThrow({ where: { id: rec.id } })).status).toBe("DISMISSED");
      expect((await prisma.recommendationAction.findFirstOrThrow({ where: { recommendationId: rec.id, kind: "DISMISSED" } })).note).toBe(
        "not worth it",
      );

      // can't mark a dismissed one applied
      await expect(transitionRecommendation(prisma, rec.id, "mark_applied", {})).rejects.toBeInstanceOf(
        RecommendationTransitionError,
      );

      // reopen -> PENDING, expiry refreshed
      const { recommendation } = await transitionRecommendation(prisma, rec.id, "reopen", { userId: "admin-1" });
      expect(recommendation.status).toBe("PENDING");
      expect(recommendation.expiresAt.getTime()).toBeGreaterThan(Date.now());

      // now the full apply path works
      await transitionRecommendation(prisma, rec.id, "approve", {});
      const { recommendation: applied } = await transitionRecommendation(prisma, rec.id, "mark_applied", {});
      expect(applied.status).toBe("APPLIED_EXTERNALLY");

      const kinds = (await prisma.recommendationAction.findMany({ where: { recommendationId: rec.id }, orderBy: { createdAt: "asc" } })).map(
        (a) => a.kind,
      );
      expect(kinds).toEqual(["DISMISSED", "REOPENED", "APPROVED", "MARKED_APPLIED"]);
    });

    it("rejects an out-of-order transition with a 409 error", async () => {
      const rec = await makeRec();
      await transitionRecommendation(prisma, rec.id, "dismiss", {});
      await expect(transitionRecommendation(prisma, rec.id, "approve", {})).rejects.toMatchObject({ status: 409 });
    });

    it("copyInstruction is scoped to one channel + currency, never claims a push", () => {
      const airbnb = {
        kind: "DECREASE_PRICE",
        platform: "AIRBNB",
        currency: "USD",
        roomName: "Room 3",
        stayDateStart: D("2026-09-14"),
        stayDateEnd: D("2026-09-17"),
        recommendedMinMinor: 7200,
        recommendedMaxMinor: 8100,
        reasons: ["x"],
      } as unknown as Recommendation;
      const s = copyInstruction(airbnb);
      expect(s).toMatch(/\$72–\$81 on Airbnb/);
      expect(s).not.toMatch(/₾|Booking\.com/);
      expect(s).not.toMatch(/changed on|updated on|pushed to/i);
      expect(s).toMatch(/manually/i);

      const booking = { ...airbnb, platform: "BOOKING", currency: "GEL", recommendedMinMinor: 18000, recommendedMaxMinor: 21000 } as unknown as Recommendation;
      const b = copyInstruction(booking);
      expect(b).toMatch(/₾180–₾210 on Booking\.com/);
      expect(b).not.toMatch(/\$|\bAirbnb\b/);
    });
  });

  describe("HTTP: bulk approve + list history", () => {
    it("POST /api/recommendations/bulk approves several and records an audit row for each", async () => {
      const { POST } = await import("@/app/api/recommendations/bulk/route");
      const a = await makeRec();
      const b = await makeRec({ fingerprint: "fp-b" });
      const c = await makeRec({ fingerprint: "fp-c", status: "DISMISSED" });

      const res = await POST(
        new NextRequest("http://localhost/api/recommendations/bulk", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ ids: [a.id, b.id, c.id], action: "approve" }),
        }),
      );
      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body.applied).toBe(2); // a + b
      expect(body.skipped).toBe(1); // c was DISMISSED — needs reopen first
      expect((await prisma.recommendation.findUniqueOrThrow({ where: { id: a.id } })).status).toBe("APPROVED");
      expect(await prisma.recommendationAction.count({ where: { kind: "APPROVED" } })).toBe(2);
    });

    it("GET /api/recommendations includes the per-recommendation action history", async () => {
      const { GET } = await import("@/app/api/recommendations/route");
      const rec = await makeRec();
      await transitionRecommendation(prisma, rec.id, "approve", { userId: "admin-1", email: "admin@woodside.test" });

      const res = await GET(new NextRequest("http://localhost/api/recommendations?status=all"));
      const body = await res.json();
      const found = body.recommendations.find((r: { id: string }) => r.id === rec.id);
      expect(found.status).toBe("APPROVED");
      expect(found.history.map((h: { kind: string }) => h.kind)).toContain("APPROVED");
      expect(found.history.some((h: { actorEmail: string }) => h.actorEmail === "admin@woodside.test")).toBe(true);
    });
  });
});
