import { afterAll, beforeEach, describe, expect, it } from "vitest";
import type { PrismaClient } from "@prisma/client";
import { NextRequest } from "next/server";
import { runFeedSync } from "@/domain/ingest/runFeedSync";
import { finalizeCanonical } from "@/domain/canonical/finalize";
import { captureSnapshot } from "@/domain/analytics/snapshot";
import { runRevenueEngine } from "@/domain/revenue/engine";
import { POST as recCronPOST } from "@/app/api/cron/recommendations/route";
import { boundFixtureFetch, hasTestDb, okBody, plusDays, resetDb, seedTopology, testPrisma } from "./helpers";

const cal = (...ve: string[]) => ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//x//EN", ...ve, "END:VCALENDAR"].join("\n");
const compact = (iso: string) => iso.replace(/-/g, "");
const ve = (uid: string, s: string, e: string) =>
  ["BEGIN:VEVENT", `UID:${uid}`, `DTSTART;VALUE=DATE:${compact(s)}`, `DTEND;VALUE=DATE:${compact(e)}`, "SUMMARY:Reserved", "END:VEVENT"].join("\n");

describe.skipIf(!hasTestDb)("recommendation persistence + idempotency (integration)", () => {
  let prisma: PrismaClient;
  beforeEach(async () => {
    prisma = testPrisma();
    await resetDb(prisma);
  });
  afterAll(async () => {
    await prisma?.$disconnect();
  });

  const ingest = (listingId: string, body: string) =>
    runFeedSync(listingId, null, { prisma, fetchImpl: boundFixtureFetch(okBody(body)) }).then((s) => s.dirtyRoomIds);
  const now = () => new Date(`${plusDays(0)}T03:00:00Z`);

  async function seedOrphan() {
    const { listingIds, roomIds } = await seedTopology(prisma);
    await prisma.roomPrice.create({ data: { roomId: roomIds["room-2"]!, amountMinor: 9000 } });
    const a = await ingest(listingIds["abnb-2"]!, cal(ve("g1@a", plusDays(10), plusDays(12)), ve("g2@a", plusDays(13), plusDays(15))));
    await finalizeCanonical(prisma, a);
    await captureSnapshot(prisma, { trigger: "MANUAL", captureDate: plusDays(0), now: new Date(`${plusDays(0)}T02:00:00Z`) });
    return { listingIds, roomIds };
  }

  it("upserts by fingerprint — a second run updates the same row, does not duplicate", async () => {
    await seedOrphan();

    const r1 = await runRevenueEngine(prisma, { now: now() });
    expect(r1.created).toBeGreaterThan(0);
    const afterFirst = await prisma.recommendation.count();
    const orphan1 = await prisma.recommendation.findFirstOrThrow({ where: { detector: "orphan_night" } });

    const r2 = await runRevenueEngine(prisma, { now: new Date(`${plusDays(0)}T04:00:00Z`) });
    expect(r2.created).toBe(0);
    expect(r2.updated).toBeGreaterThan(0);
    expect(await prisma.recommendation.count()).toBe(afterFirst);
    const orphan2 = await prisma.recommendation.findFirstOrThrow({ where: { detector: "orphan_night" } });
    expect(orphan2.id).toBe(orphan1.id); // same row
    expect(orphan2.generatedAt.getTime()).toBeGreaterThan(orphan1.generatedAt.getTime()); // recomputed

    // exactly one GENERATED audit row for it
    expect(await prisma.recommendationAction.count({ where: { recommendationId: orphan1.id, kind: "GENERATED" } })).toBe(1);
  });

  it("leaves an APPROVED recommendation untouched on the next regen", async () => {
    await seedOrphan();
    await runRevenueEngine(prisma, { now: now() });
    const orphan = await prisma.recommendation.findFirstOrThrow({ where: { detector: "orphan_night" } });
    await prisma.recommendation.update({ where: { id: orphan.id }, data: { status: "APPROVED", confidenceScore: 0.11 } });

    await runRevenueEngine(prisma, { now: new Date(`${plusDays(0)}T05:00:00Z`) });
    const after = await prisma.recommendation.findUniqueOrThrow({ where: { id: orphan.id } });
    expect(after.status).toBe("APPROVED");
    expect(after.confidenceScore).toBe(0.11); // not recomputed
  });

  it("expires a live PENDING recommendation whose signal no longer fires", async () => {
    const { listingIds, roomIds } = await seedOrphan();
    await runRevenueEngine(prisma, { now: now() });
    const orphan = await prisma.recommendation.findFirstOrThrow({ where: { detector: "orphan_night" } });
    expect(orphan.status).toBe("PENDING");

    // fill the orphan night — the gap is gone
    await ingest(listingIds["abnb-2"]!, cal(ve("g1@a", plusDays(10), plusDays(15))));
    await finalizeCanonical(prisma, [roomIds["room-2"]!]);
    await captureSnapshot(prisma, { trigger: "MANUAL", captureDate: plusDays(0), now: new Date(`${plusDays(0)}T06:00:00Z`) });

    const r = await runRevenueEngine(prisma, { now: new Date(`${plusDays(0)}T07:00:00Z`) });
    expect(r.expired).toBeGreaterThan(0);
    const after = await prisma.recommendation.findUniqueOrThrow({ where: { id: orphan.id } });
    expect(after.status).toBe("PENDING"); // status is unchanged...
    expect(after.expiresAt.getTime()).toBeLessThanOrEqual(new Date(`${plusDays(0)}T07:00:00Z`).getTime()); // ...but it's expired
    expect(await prisma.recommendationAction.count({ where: { recommendationId: orphan.id, kind: "SUPERSEDED" } })).toBe(1);
  });

  it("POST /api/cron/recommendations requires the bearer and runs the engine + brief idempotently", async () => {
    await seedOrphan();
    const url = "http://localhost/api/cron/recommendations";

    expect((await recCronPOST(new NextRequest(url, { method: "POST" }))).status).toBe(401);

    const auth = { authorization: `Bearer ${process.env.CRON_SECRET}` };
    const r1 = await recCronPOST(new NextRequest(url, { method: "POST", headers: auth }));
    expect(r1.status).toBe(200);
    const b1 = await r1.json();
    expect(b1.ok).toBe(true);
    expect(b1.engine.created).toBeGreaterThan(0);
    expect(b1.engine.deferred).toEqual(expect.arrayContaining(["underpriced_vs_market", "high_market_demand"]));
    expect(["OK", "FALLBACK", "SKIPPED"]).toContain(b1.brief.status);

    const before = await prisma.recommendation.count();
    const r2 = await recCronPOST(new NextRequest(url, { method: "POST", headers: auth }));
    expect(r2.status).toBe(200);
    expect((await r2.json()).engine.created).toBe(0);
    expect(await prisma.recommendation.count()).toBe(before);
    expect(await prisma.dailyBrief.count()).toBe(1); // one brief per day
  });
});
