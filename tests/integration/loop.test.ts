import { afterAll, beforeEach, describe, expect, it } from "vitest";
import type { PrismaClient } from "@prisma/client";
import { runFeedSync } from "@/domain/ingest/runFeedSync";
import { finalizeCanonical } from "@/domain/canonical/finalize";
import { boundFixtureFetch, hasTestDb, icalWith, okBody, plusDays, resetDb, seedTopology, testPrisma } from "./helpers";

const cal = (...ve: string[]) => ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//x//EN", ...ve, "END:VCALENDAR"].join("\n");
const compact = (iso: string) => iso.replace(/-/g, "");
const blockVe = (uid: string, s: string, e: string) =>
  ["BEGIN:VEVENT", `UID:${uid}`, `DTSTART;VALUE=DATE:${compact(s)}`, `DTEND;VALUE=DATE:${compact(e)}`, "SUMMARY:CLOSED - Not available", "END:VEVENT"].join("\n");
const reservedVe = (uid: string, s: string, e: string) =>
  [
    "BEGIN:VEVENT",
    `UID:${uid}`,
    `DTSTART;VALUE=DATE:${compact(s)}`,
    `DTEND;VALUE=DATE:${compact(e)}`,
    "SUMMARY:Reserved",
    "DESCRIPTION:Reservation URL: https://www.airbnb.com/hosting/reservations/HMX",
    "END:VEVENT",
  ].join("\n");

describe.skipIf(!hasTestDb)("sync-loop prevention (integration)", () => {
  let prisma: PrismaClient;
  beforeEach(async () => {
    prisma = testPrisma();
    await resetDb(prisma);
  });
  afterAll(async () => {
    await prisma?.$disconnect();
  });

  const ingest = async (listingId: string, body: string) =>
    (await runFeedSync(listingId, null, { prisma, fetchImpl: boundFixtureFetch(okBody(body)) })).dirtyRoomIds;
  const feedBody = (listingId: string) =>
    prisma.generatedFeed.findUniqueOrThrow({ where: { listingId } }).then((f) => f.body);

  it("a combined-listing block re-imported on the individual room feed is suppressed", async () => {
    const { listingIds } = await seedTopology(prisma);
    const s = plusDays(30);
    const e = plusDays(35);

    const dLodge = await ingest(listingIds["abnb-lodge"]!, cal(reservedVe("lodge@a", s, e)));
    await finalizeCanonical(prisma, dLodge);

    // Woodside #1's own generated feed carries that block; Airbnb re-exports it back on the #1 feed.
    const w1feed = await feedBody(listingIds["abnb-1"]!);
    await runFeedSync(listingIds["abnb-1"]!, null, { prisma, fetchImpl: boundFixtureFetch(okBody(w1feed)) });
    await runFeedSync(listingIds["abnb-1"]!, null, { prisma, fetchImpl: boundFixtureFetch(okBody(w1feed)) });

    expect(await prisma.reservation.count({ where: { sourceListingId: listingIds["abnb-1"], status: { not: "CANCELLED" } } })).toBe(0);
    expect(await prisma.syncEvent.count({ where: { listingId: listingIds["abnb-1"], type: "LOOP_SUPPRESSED" } })).toBeGreaterThan(0);
    expect(await prisma.conflict.count()).toBe(0);
  });

  it("re-importing our own generated feed verbatim is suppressed via the UID namespace", async () => {
    const { listingIds } = await seedTopology(prisma);
    const s = plusDays(60);
    const e = plusDays(63);

    // An Airbnb reservation on room 3 -> our Booking.com Room 3 feed emits a block for those dates.
    const d = await ingest(listingIds["abnb-3"]!, cal(reservedVe("ab3@a", s, e)));
    await finalizeCanonical(prisma, d);
    const bk3feed = await feedBody(listingIds["bk-3"]!);
    expect(bk3feed).toContain("BEGIN:VEVENT");

    // Booking.com re-exports our feed unchanged: the events still carry our
    // `woodside-<listingId>-...@sync` UIDs, so they are dropped regardless of status.
    await runFeedSync(listingIds["bk-3"]!, null, { prisma, fetchImpl: boundFixtureFetch(okBody(bk3feed)) });
    expect(await prisma.reservation.count({ where: { sourceListingId: listingIds["bk-3"] } })).toBe(0);
    expect(await prisma.syncEvent.count({ where: { listingId: listingIds["bk-3"], type: "LOOP_SUPPRESSED" } })).toBeGreaterThan(0);
  });

  it("an isolated Booking.com 'CLOSED' event matching our emitted range is counted, not mistaken for an echo", async () => {
    const { listingIds, roomIds } = await seedTopology(prisma);
    const s = plusDays(90);
    const e = plusDays(91); // single night -> an isolated coalesced outbound range

    // Something blocks room 4 for that night, so our Upper Chalet – Room 4 feed
    // emits exactly [s, e).
    const dA = await ingest(listingIds["abnb-4"]!, cal(reservedVe("ab4@a", s, e)));
    await finalizeCanonical(prisma, dA);
    expect(await feedBody(listingIds["bk-4"]!)).toContain("BEGIN:VEVENT");

    // Booking.com's feed carries a real reservation for that exact night, with
    // Booking's own UID and Booking's generic "CLOSED - Not available" summary —
    // the shape is indistinguishable from a reflected block, but deriveStatus
    // classifies BOOKING events as CONFIRMED, so it must not be range-suppressed.
    const dB = await ingest(
      listingIds["bk-4"]!,
      cal(blockVe("bk4-real-6525022761@booking.com", s, e)),
    );
    const fin = await finalizeCanonical(prisma, [...new Set([...dA, ...dB])]);

    const bk = await prisma.reservation.findMany({
      where: { sourceListingId: listingIds["bk-4"], cancelledAt: null, isEchoSuppressed: false },
    });
    expect(bk).toHaveLength(1);
    expect(bk[0]!.status).toBe("CONFIRMED"); // counted as real occupancy, not dropped
    // The unavoidable cost: it also can't be told apart from an echo, so it
    // surfaces as a conflict rather than silently vanishing (the safe direction).
    expect(fin.conflictsCreated).toBe(1);
    expect((await prisma.conflict.findFirstOrThrow()).roomId).toBe(roomIds["room-4"]);
  });

  it("a genuine independent guest booking on the same room+dates is NOT suppressed and raises a conflict", async () => {
    const { listingIds, roomIds } = await seedTopology(prisma);
    const s = plusDays(70);
    const e = plusDays(74);

    const d = await ingest(listingIds["abnb-3"]!, cal(reservedVe("ab3@a", s, e)));
    await finalizeCanonical(prisma, d);

    // Booking.com feed for Room 3 brings a real reservation (Reserved shape) on the same dates.
    const d2 = await ingest(listingIds["bk-3"]!, cal(reservedVe("bk3-real@b", s, e)));
    const fin = await finalizeCanonical(prisma, [...new Set([...d, ...d2])]);

    expect(await prisma.reservation.count({ where: { sourceListingId: listingIds["bk-3"], status: "CONFIRMED" } })).toBe(1);
    expect(fin.conflictsCreated).toBe(1);
    const c = await prisma.conflict.findFirstOrThrow();
    expect(c.roomId).toBe(roomIds["room-3"]);
  });
});
