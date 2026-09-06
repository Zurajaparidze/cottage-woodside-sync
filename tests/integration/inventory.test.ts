import { afterAll, beforeEach, describe, expect, it } from "vitest";
import type { PrismaClient } from "@prisma/client";
import { runFeedSync } from "@/domain/ingest/runFeedSync";
import { finalizeCanonical } from "@/domain/canonical/finalize";
import { buildInventory } from "@/domain/inventory";
import { toDbDate } from "@/lib/dates";
import { boundFixtureFetch, hasTestDb, icalWith, okBody, plusDays, resetDb, seedTopology, testPrisma } from "./helpers";

describe.skipIf(!hasTestDb)("buildInventory (integration)", () => {
  let prisma: PrismaClient;
  beforeEach(async () => {
    prisma = testPrisma();
    await resetDb(prisma);
  });
  afterAll(async () => {
    await prisma?.$disconnect();
  });

  async function ingest(listingId: string, ics: string): Promise<string[]> {
    return (await runFeedSync(listingId, null, { prisma, fetchImpl: boundFixtureFetch(okBody(ics)) })).dirtyRoomIds;
  }

  /** The one day of interest, as a [day, day+1) inventory range. */
  const dayRange = (day: string) => ({ from: day, to: plusDaysFrom(day, 1) });
  function plusDaysFrom(iso: string, days: number): string {
    const d = new Date(`${iso}T00:00:00.000Z`);
    d.setUTCDate(d.getUTCDate() + days);
    return d.toISOString().slice(0, 10);
  }

  it("all rooms free: 5 available, nothing occupied", async () => {
    await seedTopology(prisma);
    const day = plusDays(10);

    const result = await buildInventory(prisma, dayRange(day));

    expect(result.totalRooms).toBe(5);
    expect(result.days).toHaveLength(1);
    expect(result.days[0]).toMatchObject({ date: day, availableCount: 5, soldOut: false });
    expect(result.days[0]!.rooms.every((r) => r.occupiedBy === null)).toBe(true);
  });

  it("one individual booking: 4 available, that room marked INDIVIDUAL", async () => {
    const { listingIds, roomIds } = await seedTopology(prisma);
    const day = plusDays(20);
    const dirty = await ingest(
      listingIds["abnb-1"]!,
      icalWith({ uid: "ind-1@airbnb.com", start: day, end: plusDays(23), prodid: "-//Airbnb//EN" }),
    );
    await finalizeCanonical(prisma, dirty);

    const result = await buildInventory(prisma, dayRange(day));
    const { availableCount, soldOut, rooms } = result.days[0]!;
    expect(availableCount).toBe(4);
    expect(soldOut).toBe(false);

    const room1 = rooms.find((r) => r.roomId === roomIds["room-1"])!;
    expect(room1.occupiedBy).toMatchObject({
      category: "INDIVIDUAL",
      countsAsUnavailable: true,
      source: "AIRBNB",
      listingId: listingIds["abnb-1"],
      listingName: "abnb-1",
    });
    expect(rooms.filter((r) => r.roomId !== roomIds["room-1"]).every((r) => r.occupiedBy === null)).toBe(true);
  });

  it("a 2BR Suite booking: 3 available, exactly the 2 allocated rooms marked POOL_SUITE", async () => {
    const { listingIds, roomIds } = await seedTopology(prisma);
    const day = plusDays(30);
    const dirty = await ingest(
      listingIds["abnb-suite"]!,
      icalWith({ uid: "suite-1@airbnb.com", start: day, end: plusDays(33), prodid: "-//Airbnb//EN" }),
    );
    await finalizeCanonical(prisma, dirty);

    const result = await buildInventory(prisma, dayRange(day));
    const { availableCount, rooms } = result.days[0]!;
    expect(availableCount).toBe(3);

    // pool is empty going in, so the least-contended pair is rooms 1 & 2 (see resolve/pool.ts).
    const occupiedRoomIds = rooms.filter((r) => r.occupiedBy !== null).map((r) => r.roomId).sort();
    expect(occupiedRoomIds).toEqual([roomIds["room-1"], roomIds["room-2"]].sort());
    for (const r of rooms) {
      if (r.occupiedBy) {
        expect(r.occupiedBy).toMatchObject({ category: "POOL_SUITE", source: "AIRBNB", listingId: listingIds["abnb-suite"] });
      }
    }
  });

  it("an Entire Lodge booking: 0 available, sold out, all 5 rooms marked ENTIRE_LODGE", async () => {
    const { listingIds, roomIds } = await seedTopology(prisma);
    const day = plusDays(40);
    const dirty = await ingest(
      listingIds["abnb-lodge"]!,
      icalWith({ uid: "lodge-1@airbnb.com", start: day, end: plusDays(44), prodid: "-//Airbnb//EN" }),
    );
    await finalizeCanonical(prisma, dirty);

    const result = await buildInventory(prisma, dayRange(day));
    const { availableCount, soldOut, rooms } = result.days[0]!;
    expect(availableCount).toBe(0);
    expect(soldOut).toBe(true);
    for (const slug of ["room-1", "room-2", "room-3", "room-4", "room-5"] as const) {
      const room = rooms.find((r) => r.roomId === roomIds[slug])!;
      expect(room.occupiedBy).toMatchObject({ category: "ENTIRE_LODGE", listingId: listingIds["abnb-lodge"] });
    }
  });

  it("a manual block reduces availableCount just like a reservation, tagged MANUAL_BLOCK in the breakdown", async () => {
    const { roomIds } = await seedTopology(prisma);
    const day = plusDays(50);
    await prisma.reservation.create({
      data: {
        roomId: roomIds["room-2"]!,
        source: "MANUAL",
        sourceListingId: null,
        externalUid: "manual:test-1",
        sourceEventGroupId: "manual:test-1",
        startDate: toDbDate(day),
        endDate: toDbDate(plusDays(52)),
        status: "BLOCKED",
        summary: "Owner block",
        fingerprint: "manual-test-1",
      },
    });
    await finalizeCanonical(prisma, [roomIds["room-2"]!]);

    const result = await buildInventory(prisma, dayRange(day));
    const { availableCount, rooms } = result.days[0]!;
    // a manually-blocked room (e.g. for maintenance) isn't actually sellable
    // that day, so it counts against availableCount exactly like a reservation —
    // only the breakdown category tells you *why* it's occupied.
    expect(availableCount).toBe(4);
    const room2 = rooms.find((r) => r.roomId === roomIds["room-2"])!;
    expect(room2.occupiedBy).toMatchObject({ category: "MANUAL_BLOCK", source: "MANUAL", countsAsUnavailable: true });
  });

  it("a Booking.com 'CLOSED - Not available' event counts as a real reservation (feed is availability-only)", async () => {
    const { listingIds, roomIds } = await seedTopology(prisma);
    const day = plusDays(55);
    // Booking.com labels every event this way — booking or hold, indistinguishable.
    const dirty = await ingest(
      listingIds["bk-3"]!,
      icalWith({ uid: "bk-closed-1@booking.com", start: day, end: plusDays(58), summary: "CLOSED - Not available", prodid: "-//Booking.com//EN" }),
    );
    await finalizeCanonical(prisma, dirty);

    const result = await buildInventory(prisma, dayRange(day));
    const { availableCount, rooms } = result.days[0]!;
    expect(availableCount).toBe(4); // room 3 IS taken — must not show as sellable

    const room3 = rooms.find((r) => r.roomId === roomIds["room-3"])!;
    expect(room3.occupiedBy).toMatchObject({ category: "INDIVIDUAL", source: "BOOKING", countsAsUnavailable: true });
  });

  it("an ambiguous imported 'not available' block is shown but does NOT reduce availableCount", async () => {
    const { listingIds, roomIds } = await seedTopology(prisma);
    const day = plusDays(60);
    // A block-shaped event (not a reservation) — the shape Airbnb/Booking.com use
    // both for genuine third-party holds and for re-exporting our own feed.
    const dirty = await ingest(
      listingIds["abnb-3"]!,
      icalWith({ uid: "imp-1@airbnb.com", start: day, end: plusDays(63), summary: "Airbnb (Not available)", prodid: "-//Airbnb//EN" }),
    );
    await finalizeCanonical(prisma, dirty);

    const result = await buildInventory(prisma, dayRange(day));
    const { availableCount, soldOut, rooms } = result.days[0]!;
    expect(availableCount).toBe(5); // not reduced — we can't attribute this block
    expect(soldOut).toBe(false);

    const room3 = rooms.find((r) => r.roomId === roomIds["room-3"])!;
    expect(room3.occupiedBy).toMatchObject({ category: "IMPORTED_BLOCK", countsAsUnavailable: false });
  });
});
