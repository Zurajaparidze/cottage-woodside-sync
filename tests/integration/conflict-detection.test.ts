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
 * Characterization matrix for `finalizeCanonical`'s conflict detection.
 * A conflict is raised ONLY for two CONFIRMED, non-echo, non-cancelled
 * reservations on the same room that come from different source events.
 * These tests record the current yes/no outcomes; they do not assert intent.
 */

const cal = (...ve: string[]) => ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//x//EN", ...ve, "END:VCALENDAR"].join("\n");
const compact = (iso: string) => iso.replace(/-/g, "");
const ve = (uid: string, s: string, e: string, summary = "Reserved") =>
  ["BEGIN:VEVENT", `UID:${uid}`, `DTSTART;VALUE=DATE:${compact(s)}`, `DTEND;VALUE=DATE:${compact(e)}`, `SUMMARY:${summary}`, "END:VEVENT"].join("\n");

describe.skipIf(!hasTestDb)("conflict detection matrix (integration)", () => {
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

  it("CONFLICT: Airbnb-CONFIRMED vs Booking-CONFIRMED on the same room, different source events", async () => {
    const { listingIds, roomIds } = await seedTopology(prisma);
    const s = plusDays(20);
    const d1 = await sync(listingIds["abnb-3"]!, cal(ve("ab3@a", s, plusDays(25))));
    const d2 = await sync(listingIds["bk-3"]!, cal(ve("bk3@b", plusDays(22), plusDays(27))));

    const fin = await finalizeCanonical(prisma, [...new Set([...d1, ...d2])]);
    expect(fin.conflictsCreated).toBe(1);

    const c = await prisma.conflict.findFirstOrThrow();
    expect(c).toMatchObject({ roomId: roomIds["room-3"], status: "OPEN" });
    expect(c.overlapStart.toISOString().slice(0, 10)).toBe(plusDays(22));
    expect(c.overlapEnd.toISOString().slice(0, 10)).toBe(plusDays(25));
    // both reservations are kept
    expect(await prisma.reservation.count({ where: { roomId: roomIds["room-3"], status: "CONFIRMED", cancelledAt: null } })).toBe(2);
    // a second finalize does not duplicate the conflict
    expect((await finalizeCanonical(prisma, [roomIds["room-3"]!])).conflictsCreated).toBe(0);
  });

  it("CONFLICT: two Booking.com holds on the same room from different UIDs (Booking events are all CONFIRMED)", async () => {
    const { listingIds, roomIds } = await seedTopology(prisma);
    const s = plusDays(30);
    const d1 = await sync(listingIds["bk-2"]!, cal(ve("bk2-a@b", s, plusDays(35), "CLOSED - Not available")));
    // second Booking event, overlapping, different UID -> both derive to CONFIRMED
    const d2 = await sync(listingIds["bk-2"]!, cal(
      ve("bk2-a@b", s, plusDays(35), "CLOSED - Not available"),
      ve("bk2-b@b", plusDays(33), plusDays(38), "CLOSED - Not available"),
    ));

    const fin = await finalizeCanonical(prisma, [...new Set([...d1, ...d2])]);
    expect(fin.conflictsCreated).toBe(1);
    expect((await prisma.conflict.findFirstOrThrow()).roomId).toBe(roomIds["room-2"]);
  });

  it("NO CONFLICT: same stay via the Entire Lodge fan-out AND the individual room's own block feed (shared vs plain block)", async () => {
    const { listingIds, roomIds } = await seedTopology(prisma);
    const s = plusDays(40);
    const e = plusDays(44);

    const dLodge = await sync(listingIds["abnb-lodge"]!, cal(ve("lodge@a", s, e)));
    // Airbnb #1 feed shows the same window as a plain "Not available" block
    const d1 = await sync(listingIds["abnb-1"]!, cal(ve("w1blk@a", s, e, "Airbnb (Not available)")));

    const fin = await finalizeCanonical(prisma, [...new Set([...dLodge, ...d1])]);
    expect(fin.conflictsCreated).toBe(0);
    // room 1 blocked, attributed to the guest reservation (higher priority than the imported block)
    const blocks = await prisma.availabilityBlock.findMany({ where: { roomId: roomIds["room-1"] } });
    expect(blocks.every((b) => b.reason === "RESERVATION")).toBe(true);
  });

  it("NO CONFLICT: a guest CONFIRMED vs an imported BLOCKED hold on the same room (one side is not CONFIRMED)", async () => {
    const { listingIds, roomIds } = await seedTopology(prisma);
    const s = plusDays(50);
    const d1 = await sync(listingIds["abnb-4"]!, cal(ve("ab4-res@a", s, plusDays(55), "Reserved")));
    // Airbnb #4 also carries an unrelated plain block overlapping the same dates
    const d2 = await sync(listingIds["abnb-4"]!, cal(
      ve("ab4-res@a", s, plusDays(55), "Reserved"),
      ve("ab4-blk@a", plusDays(52), plusDays(57), "Airbnb (Not available)"),
    ));

    const fin = await finalizeCanonical(prisma, [...new Set([...d1, ...d2])]);
    expect(fin.conflictsCreated).toBe(0);
    expect(await prisma.reservation.count({ where: { sourceListingId: listingIds["abnb-4"]!, status: "BLOCKED", cancelledAt: null } })).toBe(1);
  });

  it("NO CONFLICT: a manual block overlapping a guest CONFIRMED on the same room (manual is status BLOCKED)", async () => {
    const { listingIds, roomIds } = await seedTopology(prisma);
    const s = plusDays(60);
    const dGuest = await sync(listingIds["bk-5"]!, cal(ve("bk5@b", s, plusDays(65), "Reserved")));

    // manual block == a Reservation row with source MANUAL, status BLOCKED (what /api/rooms/:id/block writes)
    await prisma.reservation.create({
      data: {
        roomId: roomIds["room-5"]!,
        source: "MANUAL",
        sourceListingId: null,
        externalUid: "manual:test-uuid",
        sourceEventGroupId: "manual:test-uuid",
        startDate: new Date(`${plusDays(62)}T00:00:00.000Z`),
        endDate: new Date(`${plusDays(67)}T00:00:00.000Z`),
        status: "BLOCKED",
        summary: "Manual block",
        fingerprint: "manual-fp-test",
        allocationStatus: "NOT_APPLICABLE",
      },
    });

    const fin = await finalizeCanonical(prisma, [...new Set([...dGuest, roomIds["room-5"]!])]);
    expect(fin.conflictsCreated).toBe(0);
  });

  it("NO CONFLICT: an echo-suppressed reservation overlapping a real guest booking on the same room", async () => {
    const { listingIds, roomIds } = await seedTopology(prisma);
    const s = plusDays(70);
    const dReal = await sync(listingIds["abnb-2"]!, cal(ve("ab2-real@a", s, plusDays(75), "Reserved")));

    // a row flagged as an echo of our own emitted block (isEchoSuppressed = true)
    await prisma.reservation.create({
      data: {
        roomId: roomIds["room-2"]!,
        source: "BOOKING",
        sourceListingId: listingIds["bk-2"]!,
        externalUid: "woodside-echo@sync",
        sourceEventGroupId: "echo-group",
        startDate: new Date(`${plusDays(71)}T00:00:00.000Z`),
        endDate: new Date(`${plusDays(76)}T00:00:00.000Z`),
        status: "CONFIRMED",
        isEchoSuppressed: true,
        fingerprint: "echo-fp-test",
        allocationStatus: "NOT_APPLICABLE",
      },
    });

    const fin = await finalizeCanonical(prisma, [...new Set([...dReal, roomIds["room-2"]!])]);
    expect(fin.conflictsCreated).toBe(0);
  });

  it("NO CONFLICT: back-to-back stays where one checks out the day the next checks in", async () => {
    const { listingIds, roomIds } = await seedTopology(prisma);
    const d1 = await sync(listingIds["abnb-1"]!, cal(ve("a-out@a", plusDays(10), plusDays(14), "Reserved")));
    const d2 = await sync(listingIds["bk-1"]!, cal(ve("b-in@b", plusDays(14), plusDays(18), "Reserved")));

    const fin = await finalizeCanonical(prisma, [...new Set([...d1, ...d2])]);
    expect(fin.conflictsCreated).toBe(0);
  });

  it("resolving a conflict releases the widened block on the next finalize", async () => {
    const { listingIds, roomIds } = await seedTopology(prisma);
    const s = plusDays(20);
    const d1 = await sync(listingIds["abnb-3"]!, cal(ve("r1@a", s, plusDays(25))));
    const d2 = await sync(listingIds["bk-3"]!, cal(ve("r2@b", plusDays(22), plusDays(27))));
    await finalizeCanonical(prisma, [...new Set([...d1, ...d2])]);

    const c = await prisma.conflict.findFirstOrThrow();
    const blockedWhileOpen = await prisma.availabilityBlock.count({ where: { roomId: roomIds["room-3"] } });
    expect(blockedWhileOpen).toBeGreaterThan(0);

    // Cancel the Booking side on its platform (feed drops it) + mark the conflict resolved.
    await runFeedSync(listingIds["bk-3"]!, null, { prisma, fetchImpl: boundFixtureFetch(okBody(cal())) });
    await prisma.conflict.update({ where: { id: c.id }, data: { status: "RESOLVED", resolvedAt: new Date() } });

    await finalizeCanonical(prisma, [roomIds["room-3"]!]);
    // only the surviving Airbnb stay's nights remain blocked (25 - 20 = 5)
    const blocksAfter = await prisma.availabilityBlock.findMany({ where: { roomId: roomIds["room-3"] }, orderBy: { date: "asc" } });
    expect(blocksAfter).toHaveLength(5);
    expect(blocksAfter.every((b) => b.reason === "RESERVATION")).toBe(true);
  });
});
