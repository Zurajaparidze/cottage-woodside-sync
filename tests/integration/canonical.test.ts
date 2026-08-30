import { afterAll, beforeEach, describe, expect, it } from "vitest";
import type { PrismaClient } from "@prisma/client";
import { runFeedSync } from "@/domain/ingest/runFeedSync";
import { finalizeCanonical } from "@/domain/canonical/finalize";
import { boundFixtureFetch, hasTestDb, icalWith, okBody, plusDays, resetDb, seedTopology, testPrisma } from "./helpers";

describe.skipIf(!hasTestDb)("finalizeCanonical (integration)", () => {
  let prisma: PrismaClient;
  beforeEach(async () => {
    prisma = testPrisma();
    await resetDb(prisma);
  });
  afterAll(async () => {
    await prisma?.$disconnect();
  });

  async function ingest(listingId: string, ics: string): Promise<string[]> {
    const s = await runFeedSync(listingId, null, { prisma, fetchImpl: boundFixtureFetch(okBody(ics)) });
    return s.dirtyRoomIds;
  }

  it("writes per-night AvailabilityBlock rows and is idempotent", async () => {
    const { listingIds, roomIds } = await seedTopology(prisma);
    const start = plusDays(20);
    const end = plusDays(23);
    const dirty = await ingest(
      listingIds["bk-1"]!,
      icalWith({ uid: "bk-a@booking.com", start, end, summary: "Reserved", prodid: "-//Booking.com//EN" }),
    );

    const first = await finalizeCanonical(prisma, dirty);
    expect(first.canonicalRoomsChanged).toBe(1);

    const blocks = await prisma.availabilityBlock.findMany({
      where: { roomId: roomIds["room-1"] },
      orderBy: { date: "asc" },
    });
    expect(blocks).toHaveLength(3); // 3 nights, checkout day free
    expect(blocks.every((b) => b.reason === "RESERVATION")).toBe(true);

    const second = await finalizeCanonical(prisma, dirty);
    expect(second.canonicalRoomsChanged).toBe(0);
  });

  it("an Entire Lodge booking blocks all 5 rooms", async () => {
    const { listingIds, roomIds } = await seedTopology(prisma);
    const dirty = await ingest(
      listingIds["abnb-lodge"]!,
      icalWith({ uid: "lodge-a@airbnb.com", start: plusDays(40), end: plusDays(45), prodid: "-//Airbnb//EN" }),
    );
    expect(new Set(dirty).size).toBe(5);

    await finalizeCanonical(prisma, dirty);
    for (const slug of ["room-1", "room-2", "room-3", "room-4", "room-5"] as const) {
      expect(await prisma.availabilityBlock.count({ where: { roomId: roomIds[slug] } })).toBe(5);
    }
  });

  it("detects an overlap on the same room from two platforms, keeps both reservations", async () => {
    const { listingIds, roomIds } = await seedTopology(prisma);
    const d1 = await ingest(
      listingIds["abnb-3"]!,
      icalWith({ uid: "ab3@airbnb.com", start: plusDays(30), end: plusDays(35), prodid: "-//Airbnb//EN" }),
    );
    const d2 = await ingest(
      listingIds["bk-3"]!,
      icalWith({ uid: "bk3@booking.com", start: plusDays(33), end: plusDays(38), prodid: "-//Booking.com//EN" }),
    );

    const fin = await finalizeCanonical(prisma, [...new Set([...d1, ...d2])]);
    expect(fin.conflictsCreated).toBe(1);

    const conflict = await prisma.conflict.findFirst();
    expect(conflict).toMatchObject({ roomId: roomIds["room-3"], status: "OPEN" });
    expect(await prisma.reservation.count({ where: { roomId: roomIds["room-3"], status: "CONFIRMED", cancelledAt: null } })).toBe(2);
    // union of both stays is blocked
    expect(await prisma.availabilityBlock.count({ where: { roomId: roomIds["room-3"] } })).toBe(8);

    // second finalize does not create a duplicate conflict
    expect((await finalizeCanonical(prisma, [roomIds["room-3"]!])).conflictsCreated).toBe(0);
  });

  it("moves a provisional 2BR Suite allocation off a newly-contended room", async () => {
    const { listingIds, roomIds } = await seedTopology(prisma);
    const start = plusDays(50);
    const end = plusDays(54);

    // Suite books first, pool empty -> least-contended pair is rooms 1 & 2.
    const dSuite = await ingest(
      listingIds["abnb-suite"]!,
      icalWith({ uid: "suite-a@airbnb.com", start, end, prodid: "-//Airbnb//EN" }),
    );
    await finalizeCanonical(prisma, dSuite);
    let alloc = await prisma.pooledAllocation.findFirstOrThrow();
    expect(alloc.allocatedRoomIds).toEqual([roomIds["room-1"], roomIds["room-2"]]);

    // A Booking.com stay lands on room 1, overlapping.
    const dBk = await ingest(
      listingIds["bk-1"]!,
      icalWith({ uid: "bk1@booking.com", start, end, summary: "Reserved", prodid: "-//Booking.com//EN" }),
    );
    const fin = await finalizeCanonical(prisma, [...new Set([...dBk, ...dSuite])]);
    expect(fin.poolReallocations).toBeGreaterThan(0);

    alloc = await prisma.pooledAllocation.findFirstOrThrow();
    expect(alloc.allocatedRoomIds).toEqual([roomIds["room-2"], roomIds["room-3"]]);

    const suiteRows = await prisma.reservation.findMany({ where: { pooledAllocationId: alloc.id } });
    const active = suiteRows.filter((r) => r.cancelledAt === null);
    expect(active.map((r) => r.roomId).sort()).toEqual([roomIds["room-2"], roomIds["room-3"]].sort());
    expect(suiteRows.some((r) => r.roomId === roomIds["room-1"] && r.status === "CANCELLED")).toBe(true);

    // room 1 now blocked only by the Booking.com stay; no conflict raised
    expect(await prisma.conflict.count()).toBe(0);
    expect(await prisma.syncEvent.count({ where: { type: "POOL_REALLOCATED" } })).toBeGreaterThan(0);
  });
});
