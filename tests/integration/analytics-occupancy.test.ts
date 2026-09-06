import { afterAll, beforeEach, describe, expect, it } from "vitest";
import type { PrismaClient } from "@prisma/client";
import { runFeedSync } from "@/domain/ingest/runFeedSync";
import { finalizeCanonical } from "@/domain/canonical/finalize";
import { captureSnapshot } from "@/domain/analytics/snapshot";
import { computeOccupancy } from "@/domain/analytics/occupancy";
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

describe.skipIf(!hasTestDb)("occupancy analytics (integration)", () => {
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
  const noon = (iso: string) => new Date(`${iso}T09:00:00Z`); // 13:00 Tbilisi -> civil date == iso

  it("computes occupied / available / blocked / total room-nights for 30 / 60 / 90 days", async () => {
    const { listingIds, roomIds } = await seedTopology(prisma);

    // room 1: booked for the next 10 nights  (10 room-nights OCCUPIED, all in the 30d window)
    const d1 = await ingest(listingIds["abnb-1"]!, cal(ve("occ1@a", plusDays(1), plusDays(11), "Reserved")));
    // room 2: booked nights 40..50  (10 room-nights, land in the 60d window not the 30d)
    const d2 = await ingest(listingIds["bk-2"]!, cal(ve("occ2@b", plusDays(40), plusDays(50), "Reserved")));
    // room 4: an ambiguous imported hold nights 5..9  (4 room-nights BLOCKED, in the 30d window)
    const d4 = await ingest(listingIds["abnb-4"]!, cal(ve("occ4@a", plusDays(5), plusDays(9), "Airbnb (Not available)")));
    await finalizeCanonical(prisma, [...new Set([...d1, ...d2, ...d4])]);

    const captureDate = plusDays(0);
    await captureSnapshot(prisma, { trigger: "MANUAL", captureDate, now: noon(captureDate) });

    const occ = await computeOccupancy(prisma, { now: noon(captureDate) });
    expect(occ.source).toBe("snapshot");
    expect(occ.asOfDate).toBe(captureDate);
    expect(occ.today).toBe(captureDate);

    const w30 = occ.windows.find((w) => w.windowDays === 30)!;
    expect(w30.all.roomNights).toBe(5 * 30);
    expect(w30.all.occupied).toBe(10); // room 1's 10 nights
    expect(w30.all.blocked).toBe(4); // room 4's 4 ambiguous nights
    expect(w30.all.available).toBe(5 * 30 - 10 - 4);
    expect(w30.all.occupancyPct).toBe(Math.round((10 / 150) * 100));
    expect(w30.all.unavailablePct).toBe(Math.round((14 / 150) * 100));

    const w60 = occ.windows.find((w) => w.windowDays === 60)!;
    expect(w60.all.roomNights).toBe(5 * 60);
    expect(w60.all.occupied).toBe(20); // room1 (10) + room2 (10)
    expect(w60.all.blocked).toBe(4);

    const w90 = occ.windows.find((w) => w.windowDays === 90)!;
    expect(w90.all.roomNights).toBe(5 * 90);
    expect(w90.all.occupied).toBe(20);
  });

  it("splits occupancy into weekday vs weekend", async () => {
    const { listingIds } = await seedTopology(prisma);
    // Block room 1 for a fixed 14-night span; count how many of those nights are Sat/Sun.
    const from = plusDays(2);
    const to = plusDays(16);
    const d = await ingest(listingIds["abnb-1"]!, cal(ve("wk@a", from, to, "Reserved")));
    await finalizeCanonical(prisma, d);
    const captureDate = plusDays(0);
    await captureSnapshot(prisma, { trigger: "MANUAL", captureDate, now: noon(captureDate) });

    // reference: what SHOULD the weekend count be for [from, to)?
    let weekendNights = 0;
    for (let i = 0; i < 14; i++) {
      const day = new Date(`${from}T00:00:00Z`);
      day.setUTCDate(day.getUTCDate() + i);
      const wd = day.getUTCDay(); // 0 Sun .. 6 Sat
      if (wd === 0 || wd === 6) weekendNights++;
    }

    const occ = await computeOccupancy(prisma, { now: noon(captureDate) });
    const w30 = occ.windows.find((w) => w.windowDays === 30)!;
    expect(w30.weekend.occupied).toBe(weekendNights);
    expect(w30.weekday.occupied).toBe(14 - weekendNights);
    expect(w30.all.occupied).toBe(14);
    expect(w30.weekday.roomNights + w30.weekend.roomNights).toBe(w30.all.roomNights);
  });

  it("falls back to a live read of current canonical state when no snapshot exists yet", async () => {
    const { listingIds } = await seedTopology(prisma);
    const d = await ingest(listingIds["bk-3"]!, cal(ve("live@b", plusDays(3), plusDays(8), "Reserved")));
    await finalizeCanonical(prisma, d);

    const occ = await computeOccupancy(prisma, { now: noon(plusDays(0)) });
    expect(occ.source).toBe("live");
    const w30 = occ.windows.find((w) => w.windowDays === 30)!;
    expect(w30.all.occupied).toBe(5); // 5 nights on room 3
    expect(w30.all.roomNights).toBe(5 * 30);
  });

  it("uses the Asia/Tbilisi civil 'today' when choosing the rollup window start", async () => {
    const { listingIds } = await seedTopology(prisma);
    const d = await ingest(listingIds["abnb-1"]!, cal(ve("bnd@a", plusDays(1), plusDays(6), "Reserved")));
    await finalizeCanonical(prisma, d);
    const captureDate = plusDays(0);
    await captureSnapshot(prisma, { trigger: "MANUAL", captureDate, now: noon(captureDate) });

    // 09:00 UTC == 13:00 Tbilisi on `captureDate`
    const early = await computeOccupancy(prisma, { now: new Date(`${captureDate}T09:00:00Z`) });
    expect(early.today).toBe(captureDate);
    expect(early.windows[0]!.fromDate).toBe(captureDate);

    // 21:30 UTC == 01:30 next day in Tbilisi -> 'today' rolls forward one day
    const late = await computeOccupancy(prisma, { now: new Date(`${captureDate}T21:30:00Z`) });
    expect(late.today).toBe(plusDays(1));
    expect(late.windows[0]!.fromDate).toBe(plusDays(1));
    // the night of plusDays(1) is now excluded from "occupied" only if it's before the window start —
    // it is the window start, so still counted; night plusDays(0) (already past) is dropped either way.
    expect(late.windows[0]!.all.roomNights).toBe(5 * 30);
  });
});
