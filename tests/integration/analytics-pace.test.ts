import { afterAll, beforeEach, describe, expect, it } from "vitest";
import type { PrismaClient } from "@prisma/client";
import { runFeedSync } from "@/domain/ingest/runFeedSync";
import { finalizeCanonical } from "@/domain/canonical/finalize";
import { captureSnapshot } from "@/domain/analytics/snapshot";
import { computeBookingPace } from "@/domain/analytics/pace";
import { MIN_HISTORY_DAYS_FOR_PACE } from "@/domain/analytics/config";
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

describe.skipIf(!hasTestDb)("booking-pace analytics (integration)", () => {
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
  const captureFor = (dayOffset: number) =>
    captureSnapshot(prisma, {
      trigger: "BACKFILL",
      captureDate: plusDays(dayOffset),
      now: new Date(`${plusDays(dayOffset)}T02:00:00Z`),
    });

  it("reports insufficientHistory with zero or one snapshot", async () => {
    await seedTopology(prisma);

    const none = await computeBookingPace(prisma);
    expect(none.insufficientHistory).toBe(true);
    expect(none.historyDays).toBe(0);
    expect(none.windows.every((w) => w.status === "insufficient_history")).toBe(true);

    await captureFor(0);
    const one = await computeBookingPace(prisma);
    expect(one.insufficientHistory).toBe(true);
    expect(one.historyDays).toBe(1);
    expect(MIN_HISTORY_DAYS_FOR_PACE).toBe(2);
  });

  it("computes trailing net booked room-nights and the prior-period comparison", async () => {
    const { listingIds } = await seedTopology(prisma);

    // T-14 canonical state: only room 1 booked (nights 20..25 -> 5 nights).
    const d1 = await ingest(listingIds["abnb-1"]!, cal(ve("p-r1@a", plusDays(20), plusDays(25), "Reserved")));
    await finalizeCanonical(prisma, d1);
    await captureFor(-14);

    // T-7 canonical state: room 2 also booked (nights 30..34 -> 4 nights). Net vs T-14 = +4.
    const d2 = await ingest(listingIds["bk-2"]!, cal(ve("p-r2@b", plusDays(30), plusDays(34), "Reserved")));
    await finalizeCanonical(prisma, d2);
    await captureFor(-7);

    // T-0 canonical state: room 3 also booked (nights 40..45 -> 5 nights). Net vs T-7 = +5.
    const d3 = await ingest(listingIds["abnb-3"]!, cal(ve("p-r3@a", plusDays(40), plusDays(45), "Reserved")));
    await finalizeCanonical(prisma, d3);
    await captureFor(0);

    const pace = await computeBookingPace(prisma);
    expect(pace.insufficientHistory).toBe(false);
    expect(pace.historyDays).toBe(3);
    expect(pace.latestCaptureDate).toBe(plusDays(0));
    expect(pace.oldestCaptureDate).toBe(plusDays(-14));

    const w7 = pace.windows.find((w) => w.windowDays === 7)!;
    expect(w7.status).toBe("ok");
    expect(w7.trailing).toMatchObject({ flippedToBooked: 5, flippedToAvailable: 0, net: 5 });
    expect(w7.prior).toMatchObject({ net: 4 }); // the T-14 -> T-7 period
    expect(w7.deltaVsPrior).toBe(1);

    const w14 = pace.windows.find((w) => w.windowDays === 14)!;
    expect(w14.status).toBe("ok");
    // T-14 -> T-0: room 2 (+4) and room 3 (+5) both became booked
    expect(w14.trailing!.net).toBe(9);
    expect(w14.prior).toBeNull(); // no capture at/older than T-28
    expect(w14.deltaVsPrior).toBeNull();

    const w30 = pace.windows.find((w) => w.windowDays === 30)!;
    expect(w30.status).toBe("insufficient_history"); // nothing at/older than T-30
  });

  it("counts a cancellation (booked -> available) as negative pace", async () => {
    const { listingIds } = await seedTopology(prisma);

    // T-7: rooms 1 and 2 booked.
    const d1 = await ingest(listingIds["abnb-1"]!, cal(ve("c-r1@a", plusDays(20), plusDays(25), "Reserved")));
    const d2 = await ingest(listingIds["bk-2"]!, cal(ve("c-r2@b", plusDays(20), plusDays(24), "Reserved")));
    await finalizeCanonical(prisma, [...new Set([...d1, ...d2])]);
    await captureFor(-7);

    // T-0: room 2's booking is cancelled (feed drops it); room 1 stays.
    const dCancel = await ingest(listingIds["bk-2"]!, cal());
    await finalizeCanonical(prisma, dCancel);
    await captureFor(0);

    const pace = await computeBookingPace(prisma);
    const w7 = pace.windows.find((w) => w.windowDays === 7)!;
    expect(w7.trailing).toMatchObject({ flippedToBooked: 0, flippedToAvailable: 4, net: -4 });
  });
});
