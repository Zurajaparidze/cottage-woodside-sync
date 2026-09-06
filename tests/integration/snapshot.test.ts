import { afterAll, beforeEach, describe, expect, it } from "vitest";
import type { PrismaClient } from "@prisma/client";
import { NextRequest } from "next/server";
import { runFeedSync } from "@/domain/ingest/runFeedSync";
import { finalizeCanonical } from "@/domain/canonical/finalize";
import { captureSnapshot } from "@/domain/analytics/snapshot";
import { POST as snapshotCronPOST } from "@/app/api/cron/snapshot/route";
import { SNAPSHOT_WINDOW_DAYS } from "@/domain/analytics/config";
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
 * The daily snapshot job: idempotent per Asia/Tbilisi civil date, derives state
 * from current canonical (AvailabilityBlock via buildInventory), records its own
 * run for the data-quality layer.
 */

const cal = (...ve: string[]) => ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//x//EN", ...ve, "END:VCALENDAR"].join("\n");
const compact = (iso: string) => iso.replace(/-/g, "");
const ve = (uid: string, s: string, e: string, summary = "Reserved") =>
  ["BEGIN:VEVENT", `UID:${uid}`, `DTSTART;VALUE=DATE:${compact(s)}`, `DTEND;VALUE=DATE:${compact(e)}`, `SUMMARY:${summary}`, "END:VEVENT"].join("\n");

describe.skipIf(!hasTestDb)("daily snapshot job (integration)", () => {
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

  it("captures one row per (room x night) across the full window and records the run", async () => {
    await seedTopology(prisma);
    const captureDate = plusDays(0);
    const res = await captureSnapshot(prisma, { trigger: "MANUAL", captureDate, now: new Date(`${captureDate}T09:00:00Z`) });

    expect(res.ok).toBe(true);
    expect(res.windowDays).toBe(SNAPSHOT_WINDOW_DAYS);
    expect(res.roomsWritten).toBe(5);
    expect(res.daysWritten).toBe(SNAPSHOT_WINDOW_DAYS);
    expect(res.roomNightsWritten).toBe(5 * SNAPSHOT_WINDOW_DAYS);
    expect(await prisma.availabilitySnapshot.count({ where: { captureDate: new Date(`${captureDate}T00:00:00Z`) } })).toBe(
      5 * SNAPSHOT_WINDOW_DAYS,
    );

    const run = await prisma.snapshotRun.findUniqueOrThrow({ where: { captureDate: new Date(`${captureDate}T00:00:00Z`) } });
    expect(run.status).toBe("SUCCESS");
    expect(run.roomNightsWritten).toBe(5 * SNAPSHOT_WINDOW_DAYS);
    expect(run.finishedAt).not.toBeNull();
  });

  it("is idempotent — a second run for the same captureDate replaces, never duplicates", async () => {
    await seedTopology(prisma);
    const captureDate = plusDays(0);
    const now = new Date(`${captureDate}T09:00:00Z`);

    const first = await captureSnapshot(prisma, { trigger: "MANUAL", captureDate, now });
    expect(first.replacedExisting).toBe(false);

    const second = await captureSnapshot(prisma, { trigger: "MANUAL", captureDate, now });
    expect(second.replacedExisting).toBe(true);
    expect(second.roomNightsWritten).toBe(first.roomNightsWritten);

    expect(await prisma.snapshotRun.count()).toBe(1);
    expect(await prisma.availabilitySnapshot.count()).toBe(5 * SNAPSHOT_WINDOW_DAYS);
    // the surviving rows belong to the second run
    const run = await prisma.snapshotRun.findFirstOrThrow();
    expect(second.snapshotRunId).toBe(run.id);
    expect(await prisma.availabilitySnapshot.count({ where: { snapshotRunId: run.id } })).toBe(5 * SNAPSHOT_WINDOW_DAYS);
  });

  it("derives OCCUPIED / BLOCKED / AVAILABLE from current canonical state", async () => {
    const { listingIds, roomIds } = await seedTopology(prisma);
    const s = plusDays(10);
    const e = plusDays(15);

    // room 1: a real guest reservation -> OCCUPIED
    const d1 = await ingest(listingIds["abnb-1"]!, cal(ve("res1@a", s, e, "Reserved")));
    // room 4: an Airbnb plain block -> IMPORTED_BLOCK -> BLOCKED
    const d4 = await ingest(listingIds["abnb-4"]!, cal(ve("blk4@a", s, e, "Airbnb (Not available)")));
    await finalizeCanonical(prisma, [...new Set([...d1, ...d4])]);
    // room 3: an operator manual block -> OCCUPIED (counts as unavailable)
    await prisma.reservation.create({
      data: {
        roomId: roomIds["room-3"]!, source: "MANUAL", sourceListingId: null,
        externalUid: "manual:snap-test", sourceEventGroupId: "manual:snap-test",
        startDate: new Date(`${s}T00:00:00Z`), endDate: new Date(`${e}T00:00:00Z`),
        status: "BLOCKED", summary: "Manual block", fingerprint: "snap-fp", allocationStatus: "NOT_APPLICABLE",
      },
    });
    await finalizeCanonical(prisma, [roomIds["room-3"]!]);

    const captureDate = plusDays(0);
    await captureSnapshot(prisma, { trigger: "MANUAL", captureDate, now: new Date(`${captureDate}T09:00:00Z`) });

    const night = new Date(`${plusDays(12)}T00:00:00Z`);
    const rowFor = (roomId: string) =>
      prisma.availabilitySnapshot.findUniqueOrThrow({
        where: { captureDate_roomId_stayDate: { captureDate: new Date(`${captureDate}T00:00:00Z`), roomId, stayDate: night } },
      });

    expect((await rowFor(roomIds["room-1"]!)).state).toBe("OCCUPIED");
    expect((await rowFor(roomIds["room-1"]!)).occupancyCategory).toBe("INDIVIDUAL");
    expect((await rowFor(roomIds["room-3"]!)).state).toBe("OCCUPIED");
    expect((await rowFor(roomIds["room-3"]!)).occupancyCategory).toBe("MANUAL_BLOCK");
    expect((await rowFor(roomIds["room-4"]!)).state).toBe("BLOCKED");
    expect((await rowFor(roomIds["room-4"]!)).confidence).toBe("LOW"); // ambiguous hold
    expect((await rowFor(roomIds["room-2"]!)).state).toBe("AVAILABLE");
    // a far-future night with nothing on it
    const farRow = await prisma.availabilitySnapshot.findUniqueOrThrow({
      where: {
        captureDate_roomId_stayDate: {
          captureDate: new Date(`${captureDate}T00:00:00Z`),
          roomId: roomIds["room-1"]!,
          stayDate: new Date(`${plusDays(100)}T00:00:00Z`),
        },
      },
    });
    expect(farRow.state).toBe("AVAILABLE");
  });

  it("uses the Asia/Tbilisi civil date for `captureDate`, not the UTC date", async () => {
    await seedTopology(prisma);
    const base = plusDays(0);

    // 21:30 UTC == 01:30 next day in Tbilisi (UTC+4) -> captureDate is the NEXT civil day
    const late = await captureSnapshot(prisma, { trigger: "CRON", now: new Date(`${base}T21:30:00Z`) });
    expect(late.captureDate).toBe(plusDays(1));

    // 19:00 UTC == 23:00 same day in Tbilisi -> captureDate stays on `base`
    const evening = await captureSnapshot(prisma, { trigger: "CRON", now: new Date(`${base}T19:00:00Z`) });
    expect(evening.captureDate).toBe(base);

    const dates = (await prisma.snapshotRun.findMany({ orderBy: { captureDate: "asc" } })).map((r) =>
      r.captureDate.toISOString().slice(0, 10),
    );
    expect(dates).toEqual([base, plusDays(1)]);
  });

  it("the /api/cron/snapshot route requires the CRON_SECRET bearer and is idempotent per day", async () => {
    await seedTopology(prisma);
    const url = "http://localhost/api/cron/snapshot";

    // no / wrong token -> 401, nothing written
    expect((await snapshotCronPOST(new NextRequest(url, { method: "POST" }))).status).toBe(401);
    expect(
      (await snapshotCronPOST(new NextRequest(url, { method: "POST", headers: { authorization: "Bearer nope" } }))).status,
    ).toBe(401);
    expect(await prisma.snapshotRun.count()).toBe(0);

    const auth = { authorization: `Bearer ${process.env.CRON_SECRET}` };
    const r1 = await snapshotCronPOST(new NextRequest(url, { method: "POST", headers: auth }));
    expect(r1.status).toBe(200);
    const body1 = await r1.json();
    expect(body1.ok).toBe(true);
    expect(body1.trigger).toBe("CRON");

    // a same-day re-run upserts
    const r2 = await snapshotCronPOST(new NextRequest(url, { method: "POST", headers: auth }));
    expect(r2.status).toBe(200);
    expect((await r2.json()).replacedExisting).toBe(true);
    expect(await prisma.snapshotRun.count()).toBe(1);
  });

  it("records per-platform coverage on the run", async () => {
    const { listingIds } = await seedTopology(prisma);
    // one clean Airbnb sync -> Airbnb has recent success; Booking has none.
    await runFeedSync(listingIds["abnb-1"]!, null, {
      prisma,
      fetchImpl: boundFixtureFetch(okBody(cal(ve("cov@a", plusDays(5), plusDays(8))))),
    });

    const captureDate = plusDays(0);
    const res = await captureSnapshot(prisma, { trigger: "MANUAL", captureDate, now: new Date(`${captureDate}T09:00:00Z`) });
    expect(res.coverage.airbnb).toBe(true);
    expect(res.coverage.booking).toBe(false);

    const run = await prisma.snapshotRun.findFirstOrThrow();
    expect(run.airbnbCoverage).toBe(true);
    expect(run.bookingCoverage).toBe(false);
    expect(run.sourceCoverage).toBeTruthy();
  });
});
