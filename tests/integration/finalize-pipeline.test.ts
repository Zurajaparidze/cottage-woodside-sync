import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import type { PrismaClient } from "@prisma/client";
import { runFeedSync } from "@/domain/ingest/runFeedSync";
import { finalizeCanonical } from "@/domain/canonical/finalize";
import { parseIcal } from "@/domain/ical/parse";
import { assertRfc5545 } from "../support/rfc5545";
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
 * End-to-end characterization of the `finalizeCanonical` pipeline:
 *   pool self-heal -> conflict detection -> AvailabilityBlock recompute -> outbound .ics regeneration
 * Records the current shape of every stage's output for representative inputs.
 */

const cal = (...ve: string[]) => ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//x//EN", ...ve, "END:VCALENDAR"].join("\n");
const compact = (iso: string) => iso.replace(/-/g, "");
const ve = (uid: string, s: string, e: string, summary = "Reserved") =>
  ["BEGIN:VEVENT", `UID:${uid}`, `DTSTART;VALUE=DATE:${compact(s)}`, `DTEND;VALUE=DATE:${compact(e)}`, `SUMMARY:${summary}`, "END:VEVENT"].join("\n");
const fp = (roomId: string, start: string, end: string) =>
  createHash("sha256").update(`${roomId} ${start} ${end}`).digest("hex");

describe.skipIf(!hasTestDb)("finalizeCanonical pipeline end-to-end (integration)", () => {
  let prisma: PrismaClient;
  beforeEach(async () => {
    prisma = testPrisma();
    await resetDb(prisma);
  });
  afterAll(async () => {
    await prisma?.$disconnect();
  });

  const sync = (listingId: string, body: string) =>
    runFeedSync(listingId, null, { prisma, fetchImpl: boundFixtureFetch(okBody(body)) }).then((s) => s.dirtyRoomIds);

  it("clashing individual bookings: conflict raised, both stays blocked, every covering feed regenerated, ledger populated", async () => {
    const { listingIds, roomIds } = await seedTopology(prisma);
    const s = plusDays(20);
    const abnbEnd = plusDays(25);
    const bkEnd = plusDays(27);

    const dA = await sync(listingIds["abnb-1"]!, cal(ve("golden-ab1@a", s, abnbEnd)));
    const dB = await sync(listingIds["bk-1"]!, cal(ve("golden-bk1@b", plusDays(22), bkEnd)));

    const fin = await finalizeCanonical(prisma, [...new Set([...dA, ...dB])]);

    // --- stage: conflict detection ---
    expect(fin.conflictsCreated).toBe(1);
    expect(await prisma.conflict.count({ where: { status: "OPEN" } })).toBe(1);
    expect(await prisma.notification.count({ where: { kind: "CONFLICT_DETECTED" } })).toBe(1);

    // --- stage: AvailabilityBlock recompute ---
    expect(fin.canonicalRoomsChanged).toBe(1);
    const blocks = await prisma.availabilityBlock.findMany({ where: { roomId: roomIds["room-1"] }, orderBy: { date: "asc" } });
    // union of both stays: s .. bkEnd == 7 nights
    expect(blocks).toHaveLength(7);
    expect(blocks[0]!.date.toISOString().slice(0, 10)).toBe(s);
    expect(blocks.at(-1)!.date.toISOString().slice(0, 10)).toBe(plusDays(26));
    expect(blocks.every((b) => b.reason === "RESERVATION")).toBe(true);

    // --- stage: outbound feed regeneration (every FIXED listing covering room 1) ---
    expect(fin.feedsRegenerated).toBeGreaterThanOrEqual(3);
    for (const key of ["abnb-1", "bk-1", "abnb-lodge"] as const) {
      const feed = await prisma.generatedFeed.findUniqueOrThrow({ where: { listingId: listingIds[key]! } });
      expect(feed.ranges).toEqual([{ start: s, end: bkEnd }]);
      assertRfc5545(feed.body);
      expect(feed.body).toContain("SUMMARY:Not available");
      // no listing / room / guest / platform identifiers leak (the generic
      // PRODID "woodside-sync" is expected and not an identifier)
      expect(feed.body).not.toMatch(/Reserved|Room [1-9]|Woodside #\d|Upper Chalet|airbnb\.com|booking\.com/i);
      // round-trips through our own parser to the same single range
      const parsed = parseIcal(feed.body, { timezone: "Asia/Tbilisi", platform: "AIRBNB" });
      expect(parsed.map((e) => ({ s: e.startDate, e: e.endDate }))).toEqual([{ s, e: bkEnd }]);
    }

    // --- stage: echo ledger ---
    const ledger = await prisma.feedFingerprint.findUniqueOrThrow({ where: { fingerprint: fp(roomIds["room-1"]!, s, bkEnd) } });
    expect(new Set(ledger.emittedToListingIds)).toEqual(
      new Set([listingIds["abnb-1"]!, listingIds["bk-1"]!, listingIds["abnb-lodge"]!]),
    );

    // --- idempotent: re-finalize touches nothing ---
    const again = await finalizeCanonical(prisma, [roomIds["room-1"]!]);
    expect(again).toMatchObject({ conflictsCreated: 0, canonicalRoomsChanged: 0, poolReallocations: 0 });
  });

  it("2BR Suite books first, then a pool room is booked individually: self-heal moves the Suite, no conflict, feeds follow", async () => {
    const { listingIds, roomIds } = await seedTopology(prisma);
    const s = plusDays(40);
    const e = plusDays(44);

    // Suite books into the empty pool -> rooms 1 & 2.
    const dSuite = await sync(listingIds["abnb-suite"]!, cal(ve("gp-suite@a", s, e)));
    await finalizeCanonical(prisma, dSuite);
    expect((await prisma.pooledAllocation.findFirstOrThrow()).allocatedRoomIds).toEqual([
      roomIds["room-1"],
      roomIds["room-2"],
    ]);
    // Suite's own outbound feed carries its dates while it holds rooms
    expect((await prisma.generatedFeed.findUniqueOrThrow({ where: { listingId: listingIds["abnb-suite"]! } })).ranges).toEqual([
      { start: s, end: e },
    ]);

    // Room 1 is then booked individually on Airbnb, overlapping.
    const dInd = await sync(listingIds["abnb-1"]!, cal(ve("gp-ind1@a", s, e)));
    const fin = await finalizeCanonical(prisma, [...new Set([...dSuite, ...dInd])]);

    // --- stage: pool self-heal ---
    expect(fin.poolReallocations).toBeGreaterThan(0);
    const alloc = await prisma.pooledAllocation.findFirstOrThrow();
    expect(alloc.allocatedRoomIds).toEqual([roomIds["room-2"], roomIds["room-3"]]);
    expect(await prisma.syncEvent.count({ where: { type: "POOL_REALLOCATED" } })).toBeGreaterThan(0);
    expect(await prisma.notification.count({ where: { kind: "POOL_REALLOCATED" } })).toBeGreaterThan(0);

    // --- stage: conflict detection: none, because the Suite vacated room 1 cleanly ---
    expect(fin.conflictsCreated).toBe(0);
    expect(await prisma.conflict.count()).toBe(0);

    // --- stage: AvailabilityBlock recompute ---
    // room 1: only the individual booking now; room 3: newly held by the Suite
    for (const slug of ["room-1", "room-2", "room-3"] as const) {
      expect(await prisma.availabilityBlock.count({ where: { roomId: roomIds[slug]! } })).toBe(4);
    }
    expect(await prisma.availabilityBlock.count({ where: { roomId: roomIds["room-4"]! } })).toBe(0);

    // --- stage: outbound regeneration follows the move ---
    // the cancelled Suite child on room 1 leaves room 1 blocked only by the individual booking
    for (const key of ["abnb-1", "bk-1", "abnb-3", "bk-3", "abnb-suite"] as const) {
      const feed = await prisma.generatedFeed.findUniqueOrThrow({ where: { listingId: listingIds[key]! } });
      expect(feed.ranges).toEqual([{ start: s, end: e }]);
    }
  });
});
