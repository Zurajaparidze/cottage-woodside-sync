import { afterAll, beforeEach, describe, expect, it } from "vitest";
import type { PrismaClient } from "@prisma/client";
import { runFeedSync } from "@/domain/ingest/runFeedSync";
import { finalizeCanonical } from "@/domain/canonical/finalize";
import {
  boundFixtureFetch,
  hasTestDb,
  icalWith,
  okBody,
  plusDays,
  resetDb,
  seedTopology,
  testPrisma,
} from "./helpers";

/**
 * Characterization tests for de-duplication and idempotency of the ingest path.
 * They lock in current behaviour: re-running a sync over unchanged source data
 * must not create duplicate Reservation rows, and repeated identical events
 * collapse to a single row.
 */

const cal = (...ve: string[]) => ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//x//EN", ...ve, "END:VCALENDAR"].join("\n");
const compact = (iso: string) => iso.replace(/-/g, "");
const ve = (uid: string, start: string, end: string, summary = "Reserved") =>
  ["BEGIN:VEVENT", `UID:${uid}`, `DTSTART;VALUE=DATE:${compact(start)}`, `DTEND;VALUE=DATE:${compact(end)}`, `SUMMARY:${summary}`, "END:VEVENT"].join("\n");

describe.skipIf(!hasTestDb)("ingest idempotency & de-dupe (integration)", () => {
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

  it("three consecutive syncs of the same feed body create rows once, then report zero changes", async () => {
    const { listingIds } = await seedTopology(prisma);
    const L = listingIds["abnb-1"]!;
    const body = cal(ve("res@a", plusDays(10), plusDays(13)), ve("blk@a", plusDays(20), plusDays(22), "Airbnb (Not available)"));

    const r1 = await sync(L, body);
    expect(r1).toMatchObject({ ok: true, changes: 2 });
    expect(await prisma.reservation.count({ where: { sourceListingId: L } })).toBe(2);

    const r2 = await sync(L, body);
    const r3 = await sync(L, body);
    expect(r2.changes).toBe(0);
    expect(r3.changes).toBe(0);
    expect(await prisma.reservation.count({ where: { sourceListingId: L } })).toBe(2);
    // no spurious create/cancel churn in the event log
    expect(await prisma.syncEvent.count({ where: { listingId: L, type: "RESERVATION_NEW" } })).toBe(2);
    expect(await prisma.syncEvent.count({ where: { listingId: L, type: "RESERVATION_CANCELLED" } })).toBe(0);
  });

  it("re-parsing an equivalent-but-not-byte-identical feed still produces zero changes", async () => {
    const { listingIds } = await seedTopology(prisma);
    const L = listingIds["bk-2"]!;
    const s = plusDays(30);
    const e = plusDays(34);

    await sync(L, cal(ve("dup1@b", s, e), ve("dup2@b", plusDays(40), plusDays(42))));
    expect(await prisma.reservation.count({ where: { sourceListingId: L } })).toBe(2);

    // same two events, reordered + extra blank lines -> different bytes, same meaning.
    const reordered =
      "BEGIN:VCALENDAR\nVERSION:2.0\nPRODID:-//x//EN\n\n" +
      ve("dup2@b", plusDays(40), plusDays(42)) +
      "\n\n" +
      ve("dup1@b", s, e) +
      "\nEND:VCALENDAR\n";
    const r = await sync(L, reordered);
    expect(r.changes).toBe(0);
    expect(await prisma.reservation.count({ where: { sourceListingId: L } })).toBe(2);
  });

  it("a UID repeated inside a single feed body collapses to one row and stays idempotent", async () => {
    const { listingIds } = await seedTopology(prisma);
    const L = listingIds["bk-3"]!;
    const s = plusDays(15);
    const e = plusDays(18);
    const body = cal(ve("same@b", s, e), ve("same@b", s, e), ve("same@b", s, e));

    const r1 = await sync(L, body);
    expect(await prisma.reservation.count({ where: { sourceListingId: L } })).toBe(1);
    expect(r1.changes).toBe(1);

    const r2 = await sync(L, body);
    expect(r2.changes).toBe(0);
    expect(await prisma.reservation.count({ where: { sourceListingId: L } })).toBe(1);
  });

  it("the same UID + dates arriving via two different listings creates one row per listing (scoped by sourceListingId)", async () => {
    const { listingIds, roomIds } = await seedTopology(prisma);
    const s = plusDays(25);
    const e = plusDays(28);
    // Airbnb #1 and Booking Room 1 both map to room-1; both feeds carry an event
    // with the literal same UID string.
    await sync(listingIds["abnb-1"]!, cal(ve("SHARED-UID", s, e)));
    await sync(listingIds["bk-1"]!, cal(ve("SHARED-UID", s, e)));

    const rows = await prisma.reservation.findMany({ where: { roomId: roomIds["room-1"], cancelledAt: null } });
    expect(rows).toHaveLength(2);
    expect(new Set(rows.map((r) => r.sourceListingId))).toEqual(
      new Set([listingIds["abnb-1"]!, listingIds["bk-1"]!]),
    );
    // ...and they have distinct sourceEventGroupIds (group id folds in the listing id)
    expect(new Set(rows.map((r) => r.sourceEventGroupId)).size).toBe(2);
  });

  it("finalizeCanonical over unchanged reservations does not rewrite AvailabilityBlock rows", async () => {
    const { listingIds, roomIds } = await seedTopology(prisma);
    const dirty = (await sync(listingIds["bk-4"]!, cal(ve("stable@b", plusDays(12), plusDays(16))))).dirtyRoomIds;

    const first = await finalizeCanonical(prisma, dirty);
    expect(first.canonicalRoomsChanged).toBe(1);
    const blocksAfterFirst = await prisma.availabilityBlock.findMany({
      where: { roomId: roomIds["room-4"] },
      orderBy: { date: "asc" },
    });
    const computedAts = blocksAfterFirst.map((b) => b.computedAt.getTime());

    const second = await finalizeCanonical(prisma, dirty);
    expect(second.canonicalRoomsChanged).toBe(0);
    const blocksAfterSecond = await prisma.availabilityBlock.findMany({
      where: { roomId: roomIds["room-4"] },
      orderBy: { date: "asc" },
    });
    expect(blocksAfterSecond.map((b) => b.date.getTime())).toEqual(blocksAfterFirst.map((b) => b.date.getTime()));
    // untouched rows keep their original computedAt (no needless upsert)
    expect(blocksAfterSecond.map((b) => b.computedAt.getTime())).toEqual(computedAts);
  });
});
