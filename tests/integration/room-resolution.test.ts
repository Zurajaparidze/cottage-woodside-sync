import { afterAll, beforeEach, describe, expect, it } from "vitest";
import type { PrismaClient } from "@prisma/client";
import { runFeedSync } from "@/domain/ingest/runFeedSync";
import { finalizeCanonical } from "@/domain/canonical/finalize";
import {
  boundFixtureFetch,
  hasTestDb,
  okBody,
  plusDays,
  resetDb,
  seedTopology,
  testPrisma,
} from "./helpers";

/**
 * Characterization tests for resolving a source event onto physical rooms:
 * fixed fan-out for individual/combined listings, and least-contended pool
 * assignment (plus self-heal) for the 2-Bedroom Family Suite. Records current
 * behaviour only.
 */

const cal = (...ve: string[]) => ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//x//EN", ...ve, "END:VCALENDAR"].join("\n");
const compact = (iso: string) => iso.replace(/-/g, "");
const ve = (uid: string, s: string, e: string, summary = "Reserved") =>
  ["BEGIN:VEVENT", `UID:${uid}`, `DTSTART;VALUE=DATE:${compact(s)}`, `DTEND;VALUE=DATE:${compact(e)}`, `SUMMARY:${summary}`, "END:VEVENT"].join("\n");

describe.skipIf(!hasTestDb)("room resolution (integration)", () => {
  let prisma: PrismaClient;
  beforeEach(async () => {
    prisma = testPrisma();
    await resetDb(prisma);
  });
  afterAll(async () => {
    await prisma?.$disconnect();
  });

  const sync = (listingId: string, body: string) =>
    runFeedSync(listingId, null, { prisma, fetchImpl: boundFixtureFetch(okBody(body)) });

  describe("fixed fan-out", () => {
    it("an individual Airbnb room listing resolves to exactly its one mapped room", async () => {
      const { listingIds, roomIds } = await seedTopology(prisma);
      await sync(listingIds["abnb-2"]!, cal(ve("i2@a", plusDays(10), plusDays(13))));

      const rows = await prisma.reservation.findMany({ where: { sourceListingId: listingIds["abnb-2"]! } });
      expect(rows).toHaveLength(1);
      expect(rows[0]!.roomId).toBe(roomIds["room-2"]);
      expect(rows[0]!.allocationStatus).toBe("NOT_APPLICABLE");
      expect(rows[0]!.pooledAllocationId).toBeNull();
    });

    it("an individual Booking.com room-type listing resolves to exactly its one mapped room", async () => {
      const { listingIds, roomIds } = await seedTopology(prisma);
      await sync(listingIds["bk-5"]!, cal(ve("b5@b", plusDays(10), plusDays(13), "CLOSED - Not available")));

      const rows = await prisma.reservation.findMany({ where: { sourceListingId: listingIds["bk-5"]! } });
      expect(rows).toHaveLength(1);
      expect(rows[0]!.roomId).toBe(roomIds["room-5"]);
      expect(rows[0]!.status).toBe("CONFIRMED"); // Booking feed -> occupancy
    });

    it("the Entire Lodge combined listing fans out to all 5 rooms under one shared group id", async () => {
      const { listingIds } = await seedTopology(prisma);
      await sync(listingIds["abnb-lodge"]!, cal(ve("lodge@a", plusDays(20), plusDays(24))));

      const rows = await prisma.reservation.findMany({ where: { sourceListingId: listingIds["abnb-lodge"]! } });
      expect(rows).toHaveLength(5);
      expect(new Set(rows.map((r) => r.roomId)).size).toBe(5);
      expect(new Set(rows.map((r) => r.sourceEventGroupId)).size).toBe(1);
      expect(rows.every((r) => r.allocationStatus === "NOT_APPLICABLE")).toBe(true);
    });
  });

  describe("2BR Suite least-contended pool assignment", () => {
    it("with an empty pool, allocates the first two rooms in preference order (rooms 1 & 2), provisional", async () => {
      const { listingIds, roomIds } = await seedTopology(prisma);
      await sync(listingIds["abnb-suite"]!, cal(ve("suite@a", plusDays(30), plusDays(34))));

      const alloc = await prisma.pooledAllocation.findFirstOrThrow();
      expect(alloc.status).toBe("PROVISIONAL");
      expect(alloc.allocatedRoomIds).toEqual([roomIds["room-1"], roomIds["room-2"]]);
      expect(alloc.candidateRoomIds).toEqual([
        roomIds["room-1"],
        roomIds["room-2"],
        roomIds["room-3"],
        roomIds["room-4"],
      ]);

      const children = await prisma.reservation.findMany({ where: { pooledAllocationId: alloc.id } });
      expect(children).toHaveLength(2);
      expect(children.every((r) => r.allocationStatus === "PROVISIONAL" && r.status === "CONFIRMED")).toBe(true);
      expect(new Set(children.map((r) => r.roomId))).toEqual(new Set([roomIds["room-1"], roomIds["room-2"]]));
    });

    it("skips a pool room that is already contended (books rooms 2 & 3 when room 1 is taken)", async () => {
      const { listingIds, roomIds } = await seedTopology(prisma);
      const s = plusDays(40);
      const e = plusDays(44);
      await sync(listingIds["bk-1"]!, cal(ve("clash@b", s, e)));
      await sync(listingIds["abnb-suite"]!, cal(ve("suite2@a", s, e)));

      const alloc = await prisma.pooledAllocation.findFirstOrThrow();
      expect(alloc.allocatedRoomIds).toEqual([roomIds["room-2"], roomIds["room-3"]]);
    });

    it("self-heals: a provisional allocation moves off a room that becomes contended AFTER it was placed", async () => {
      const { listingIds, roomIds } = await seedTopology(prisma);
      const s = plusDays(50);
      const e = plusDays(54);

      const dSuite = (await sync(listingIds["abnb-suite"]!, cal(ve("suite3@a", s, e)))).dirtyRoomIds;
      await finalizeCanonical(prisma, dSuite);
      expect((await prisma.pooledAllocation.findFirstOrThrow()).allocatedRoomIds).toEqual([
        roomIds["room-1"],
        roomIds["room-2"],
      ]);

      const dBk = (await sync(listingIds["bk-1"]!, cal(ve("late-clash@b", s, e)))).dirtyRoomIds;
      const fin = await finalizeCanonical(prisma, [...new Set([...dSuite, ...dBk])]);
      expect(fin.poolReallocations).toBeGreaterThan(0);

      const alloc = await prisma.pooledAllocation.findFirstOrThrow();
      expect(alloc.allocatedRoomIds).toEqual([roomIds["room-2"], roomIds["room-3"]]);
      const active = await prisma.reservation.findMany({ where: { pooledAllocationId: alloc.id, cancelledAt: null } });
      expect(active.map((r) => r.roomId).sort()).toEqual([roomIds["room-2"], roomIds["room-3"]].sort());
      expect(await prisma.reservation.count({ where: { pooledAllocationId: alloc.id, roomId: roomIds["room-1"], status: "CANCELLED" } })).toBe(1);
      expect(await prisma.conflict.count()).toBe(0); // moved cleanly, no double-book
    });

    it("does NOT move a provisional allocation onto an equally-contended alternative (no oscillation)", async () => {
      const { listingIds, roomIds } = await seedTopology(prisma);
      const s = plusDays(60);
      const e = plusDays(64);

      // Contend rooms 1 & 2 equally, before the suite is placed.
      await sync(listingIds["bk-1"]!, cal(ve("c1@b", s, e)));
      await sync(listingIds["bk-2"]!, cal(ve("c2@b", s, e)));

      const dSuite = (await sync(listingIds["abnb-suite"]!, cal(ve("suite4@a", s, e)))).dirtyRoomIds;
      // least-contended pair is now rooms 3 & 4 (contention 0 each)
      await finalizeCanonical(prisma, dSuite);
      const first = await prisma.pooledAllocation.findFirstOrThrow();
      expect(first.allocatedRoomIds).toEqual([roomIds["room-3"], roomIds["room-4"]]);

      // Re-finalize with nothing changed -> allocation must be stable.
      const fin = await finalizeCanonical(prisma, dSuite);
      expect(fin.poolReallocations).toBe(0);
      expect((await prisma.pooledAllocation.findFirstOrThrow()).allocatedRoomIds).toEqual(first.allocatedRoomIds);
    });

    it("a CONFIRMED (manually pinned) allocation is never auto-moved even when its room becomes contended", async () => {
      const { listingIds, roomIds } = await seedTopology(prisma);
      const s = plusDays(70);
      const e = plusDays(74);

      const dSuite = (await sync(listingIds["abnb-suite"]!, cal(ve("suite5@a", s, e)))).dirtyRoomIds;
      await finalizeCanonical(prisma, dSuite);
      const alloc = await prisma.pooledAllocation.findFirstOrThrow();

      // Pin it (what POST /api/pooled-allocations/:id/assign does at the data layer).
      await prisma.pooledAllocation.update({ where: { id: alloc.id }, data: { status: "CONFIRMED", strategy: "MANUAL" } });
      await prisma.reservation.updateMany({ where: { pooledAllocationId: alloc.id }, data: { allocationStatus: "CONFIRMED" } });

      const dBk = (await sync(listingIds["bk-1"]!, cal(ve("clash-after-pin@b", s, e)))).dirtyRoomIds;
      const fin = await finalizeCanonical(prisma, [...new Set([...dSuite, ...dBk])]);

      expect(fin.poolReallocations).toBe(0);
      const after = await prisma.pooledAllocation.findFirstOrThrow();
      expect(after.allocatedRoomIds).toEqual([roomIds["room-1"], roomIds["room-2"]]);
      // room 1 now genuinely double-booked (Suite child + Booking stay) -> a conflict is raised
      expect(fin.conflictsCreated).toBe(1);
      expect((await prisma.conflict.findFirstOrThrow()).roomId).toBe(roomIds["room-1"]);
    });

    it("when 3 of the 4 pool rooms are already taken, the Suite still allocates 2 rooms — landing on a contended one and raising a conflict", async () => {
      const { listingIds, roomIds } = await seedTopology(prisma);
      const s = plusDays(80);
      const e = plusDays(84);

      let dirty: string[] = [];
      for (const key of ["abnb-1", "abnb-2", "abnb-3"] as const) {
        dirty = dirty.concat((await sync(listingIds[key]!, cal(ve(`${key}@a`, s, e)))).dirtyRoomIds);
      }
      const dSuite = (await sync(listingIds["abnb-suite"]!, cal(ve("suite6@a", s, e)))).dirtyRoomIds;
      const fin = await finalizeCanonical(prisma, [...new Set([...dirty, ...dSuite])]);

      const alloc = await prisma.pooledAllocation.findFirstOrThrow();
      expect(alloc.allocatedRoomIds).toHaveLength(2);
      expect(alloc.allocatedRoomIds).toContain(roomIds["room-4"]); // the only free pool room
      // the second room is contended -> exactly one new conflict on that room
      expect(fin.conflictsCreated).toBe(1);
    });
  });
});
