import { afterAll, beforeEach, describe, expect, it } from "vitest";
import type { PrismaClient } from "@prisma/client";
import { runFeedSync } from "@/domain/ingest/runFeedSync";
import { finalizeCanonical } from "@/domain/canonical/finalize";
import { captureSnapshot } from "@/domain/analytics/snapshot";
import { runRevenueEngine } from "@/domain/revenue/engine";
import {
  boundFixtureFetch,
  hasTestDb,
  okBody,
  plusDays,
  resetDb,
  seedTopology,
  testPrisma,
} from "./helpers";

const cal = (...ve: string[]) => ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//x//EN", ...ve, "END:VCALENDAR"].join("\n");
const compact = (iso: string) => iso.replace(/-/g, "");
const ve = (uid: string, s: string, e: string, summary = "Reserved") =>
  ["BEGIN:VEVENT", `UID:${uid}`, `DTSTART;VALUE=DATE:${compact(s)}`, `DTEND;VALUE=DATE:${compact(e)}`, `SUMMARY:${summary}`, "END:VEVENT"].join("\n");
const D = (iso: string) => new Date(`${iso}T00:00:00Z`);

describe.skipIf(!hasTestDb)("revenue engine — opportunity detection (integration)", () => {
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
  const snap = (offset = 0) =>
    captureSnapshot(prisma, { trigger: "BACKFILL", captureDate: plusDays(offset), now: new Date(`${plusDays(offset)}T02:00:00Z`) });
  const setBase = (roomId: string, amountMinor: number) => prisma.roomPrice.create({ data: { roomId, amountMinor } });

  it("always reports the market / demand detectors as deferred, and never emits one", async () => {
    await seedTopology(prisma);
    await snap(0);
    const res = await runRevenueEngine(prisma, { now: now() });

    expect(res.deferred.map((d) => d.detector).sort()).toEqual(["high_market_demand", "underpriced_vs_market"]);
    expect(res.deferred[0]!.reason).toMatch(/insufficient data|market intelligence not yet available/i);
    const recs = await prisma.recommendation.findMany();
    expect(recs.every((r) => !["underpriced_vs_market", "high_market_demand"].includes(r.detector))).toBe(true);
    expect(res.rejected).toEqual([]);
  });

  it("detects an orphan night deterministically (HIGH confidence) with a recommended discount", async () => {
    const { listingIds, roomIds } = await seedTopology(prisma);
    await setBase(roomIds["room-2"]!, 9000);
    // room 2 booked 10–12 and 13–15 -> the night of day 12 is an isolated 1-night gap
    const a = await ingest(listingIds["abnb-2"]!, cal(ve("g1@a", plusDays(10), plusDays(12))));
    const b = await ingest(listingIds["abnb-2"]!, cal(ve("g1@a", plusDays(10), plusDays(12)), ve("g2@a", plusDays(13), plusDays(15))));
    await finalizeCanonical(prisma, [...new Set([...a, ...b])]);
    await snap(0);

    await runRevenueEngine(prisma, { now: now() });

    const orphan = await prisma.recommendation.findFirst({ where: { detector: "orphan_night" } });
    expect(orphan).toMatchObject({ kind: "DECREASE_PRICE", confidence: "HIGH", roomId: roomIds["room-2"], currentAmountMinor: 9000 });
    expect(orphan!.stayDateStart.toISOString().slice(0, 10)).toBe(plusDays(12));
    expect(orphan!.stayDateEnd.toISOString().slice(0, 10)).toBe(plusDays(13));
    expect(orphan!.recommendedMaxMinor).toBeLessThan(9000); // a discount
    expect(orphan!.confidenceScore).toBeGreaterThanOrEqual(0.7);
  });

  it("reports weak_demand / strong_own_pace as LIMITED when snapshot history is too thin for pace", async () => {
    await seedTopology(prisma);
    await snap(0); // one snapshot only
    const res = await runRevenueEngine(prisma, { now: now() });

    expect(res.limited.map((d) => d.detector).sort()).toEqual(["strong_own_pace", "weak_demand"]);
    expect(res.limited[0]!.reason).toMatch(/booking-pace history/i);
    expect(await prisma.recommendation.count({ where: { detector: { in: ["weak_demand", "strong_own_pace"] } } })).toBe(0);
  });

  it("emits a weak_demand recommendation once pace history exists and demand is soft", async () => {
    const { roomIds } = await seedTopology(prisma);
    for (const id of Object.values(roomIds)) await setBase(id, 8000);
    // three snapshots, no new bookings between them -> pace net 0 (<= 0); occupancy ~0% (<= 45%)
    await snap(-14);
    await snap(-7);
    await snap(0);

    const res = await runRevenueEngine(prisma, { now: now() });
    expect(res.limited.some((d) => d.detector === "weak_demand")).toBe(false);

    const weak = await prisma.recommendation.findMany({ where: { detector: "weak_demand" } });
    expect(weak.length).toBeGreaterThan(0);
    const w = weak[0]!;
    expect(w.kind).toBe("DECREASE_PRICE");
    expect(w.recommendedMaxMinor).toBeLessThan(8000);
    // clipped to the [15, 45]-day band, not the whole 120-day window
    const spanDays = Math.round((w.stayDateEnd.getTime() - w.stayDateStart.getTime()) / 86_400_000);
    expect(spanDays).toBeLessThanOrEqual(45 - 15 + 1);
    expect(w.reasons.join(" ")).toMatch(/occupancy is \d+%/);
  });

  it("flags price inconsistency only when real manual prices exist for both adjacent nights", async () => {
    const { roomIds } = await seedTopology(prisma);
    // pick an offset where `off` and `off+1` are the same weekday class (both comparable)
    const isWknd = (o: number) => {
      const d = new Date();
      d.setUTCDate(d.getUTCDate() + o);
      return d.getUTCDay() === 0 || d.getUTCDay() === 6;
    };
    let off = 20;
    while (isWknd(off) !== isWknd(off + 1)) off += 1;

    // room 1: base 9000, plus a 12000 override covering [off-1, off+1) -> nights off-1 & off = $120
    await setBase(roomIds["room-1"]!, 9000);
    await prisma.roomPrice.create({
      data: { roomId: roomIds["room-1"]!, amountMinor: 12000, startDate: D(plusDays(off - 1)), endDate: D(plusDays(off + 1)) },
    });
    await snap(0);

    await runRevenueEngine(prisma, { now: now() });

    const pis = await prisma.recommendation.findMany({ where: { detector: "price_inconsistency" } });
    expect(pis.length).toBeGreaterThan(0);
    expect(pis.every((p) => p.kind === "INVESTIGATE" && p.roomId === roomIds["room-1"])).toBe(true);
    expect(pis.every((p) => /33% gap/.test(p.reasons.join(" ")))).toBe(true);
    // every flagged pair sits at a boundary of the $120 override band
    expect(pis.every((p) => {
      const s = p.stayDateStart.toISOString().slice(0, 10);
      return s >= plusDays(off - 2) && s <= plusDays(off);
    })).toBe(true);

    // rooms with no manual price never produce a price_inconsistency rec
    expect(await prisma.recommendation.count({ where: { detector: "price_inconsistency", roomId: roomIds["room-3"] } })).toBe(0);
  });
});
