import { afterAll, beforeEach, describe, expect, it } from "vitest";
import type { PrismaClient } from "@prisma/client";
import { runFeedSync } from "@/domain/ingest/runFeedSync";
import { finalizeCanonical } from "@/domain/canonical/finalize";
import { buildCommandCenter } from "@/domain/commandCenter";
import { boundFixtureFetch, hasTestDb, icalWith, okBody, plusDays, resetDb, seedTopology, testPrisma } from "./helpers";

describe.skipIf(!hasTestDb)("buildCommandCenter (integration)", () => {
  let prisma: PrismaClient;
  beforeEach(async () => {
    prisma = testPrisma();
    await resetDb(prisma);
  });
  afterAll(async () => {
    await prisma?.$disconnect();
  });

  const ingest = async (listingId: string, ics: string) =>
    (await runFeedSync(listingId, null, { prisma, fetchImpl: boundFixtureFetch(okBody(ics)) })).dirtyRoomIds;

  it("fresh property: 5 rooms free, 0% occupancy, no alerts", async () => {
    await seedTopology(prisma);
    const cc = await buildCommandCenter(prisma);

    expect(cc.totalRooms).toBe(5);
    expect(cc.availableToday).toBe(5);
    expect(cc.occupiedToday).toBe(0);
    expect(cc.occupancyPct).toBe(0);
    expect(cc.horizonDays).toBe(30);
    expect(cc.totalRoomNights).toBe(150);
    expect(cc.rooms).toHaveLength(5);
    expect(cc.rooms[0]!.days.every((s) => s === "free")).toBe(true);
    expect(cc.rooms[0]!.channels.sort()).toEqual(["AIRBNB", "BOOKING"]);
    expect(cc.conflicts).toEqual([]);
    expect(cc.feedIssues).toEqual([]);
    expect(cc.channels.map((c) => c.platform)).toEqual(["AIRBNB", "BOOKING"]);
  });

  it("a reservation shows as reserved nights and raises occupancy", async () => {
    const { listingIds, roomIds } = await seedTopology(prisma);
    const start = plusDays(2);
    const end = plusDays(5); // 3 nights inside the 30-day horizon
    const dirty = await ingest(
      listingIds["abnb-1"]!,
      icalWith({ uid: "cc-res-1@airbnb.com", start, end, summary: "Reserved", prodid: "-//Airbnb//EN" }),
    );
    await finalizeCanonical(prisma, dirty);

    const cc = await buildCommandCenter(prisma);
    const room1 = cc.rooms.find((r) => r.id === roomIds["room-1"])!;
    expect(room1.reservedNights).toBe(3);
    expect(room1.days.filter((s) => s === "reserved")).toHaveLength(3);
    expect(cc.occupiedRoomNights).toBe(3);
    expect(cc.occupancyPct).toBe(Math.round((3 / 150) * 100));
  });

  it("an ambiguous imported block reads as 'blocked' and does not count as occupied", async () => {
    const { listingIds, roomIds } = await seedTopology(prisma);
    const start = plusDays(3);
    const dirty = await ingest(
      listingIds["abnb-3"]!,
      icalWith({ uid: "cc-imp-1@airbnb.com", start, end: plusDays(6), summary: "Airbnb (Not available)", prodid: "-//Airbnb//EN" }),
    );
    await finalizeCanonical(prisma, dirty);

    const cc = await buildCommandCenter(prisma);
    const room3 = cc.rooms.find((r) => r.id === roomIds["room-3"])!;
    expect(room3.days.filter((s) => s === "blocked")).toHaveLength(3);
    expect(room3.reservedNights).toBe(0);
    expect(cc.occupiedRoomNights).toBe(0);
  });

  it("a failing feed surfaces as a feed issue, channel error, and unhealthy sync", async () => {
    const { listingIds } = await seedTopology(prisma);
    await prisma.feedState.update({
      where: { listingId: listingIds["bk-2"]! },
      data: { consecutiveFailures: 3, lastError: "HTTP 400" },
    });

    const cc = await buildCommandCenter(prisma);
    expect(cc.feedIssues).toHaveLength(1);
    expect(cc.feedIssues[0]).toMatchObject({ platform: "BOOKING", error: "HTTP 400", consecutiveFailures: 3 });
    expect(cc.channels.find((c) => c.platform === "BOOKING")!.status).toBe("error");
    expect(cc.channels.find((c) => c.platform === "BOOKING")!.failing).toBe(1);
    expect(cc.syncHealth.status).toBe("error");
  });

  it("an open conflict is returned with both sides", async () => {
    const { listingIds, roomIds } = await seedTopology(prisma);
    const s = plusDays(10);
    const e = plusDays(14);
    const d1 = await ingest(
      listingIds["abnb-3"]!,
      icalWith({ uid: "cc-ab3@airbnb.com", start: s, end: e, summary: "Reserved", prodid: "-//Airbnb//EN" }),
    );
    const d2 = await ingest(
      listingIds["bk-3"]!,
      icalWith({ uid: "cc-bk3@booking.com", start: plusDays(12), end: plusDays(16), summary: "Reserved", prodid: "-//Booking.com//EN" }),
    );
    const fin = await finalizeCanonical(prisma, [...new Set([...d1, ...d2])]);
    expect(fin.conflictsCreated).toBe(1);

    const cc = await buildCommandCenter(prisma);
    expect(cc.openConflicts).toBe(1);
    expect(cc.conflicts).toHaveLength(1);
    const c = cc.conflicts[0]!;
    expect(c.roomName).toContain("Room 3");
    expect([c.sideA.channel, c.sideB.channel].sort()).toEqual(["AIRBNB", "BOOKING"]);
    expect(c.overlapStart).toBe(plusDays(12));
  });
});
