import { afterAll, beforeEach, describe, expect, it } from "vitest";
import type { PrismaClient } from "@prisma/client";
import { runFeedSync } from "@/domain/ingest/runFeedSync";
import { boundFixtureFetch, fixture, hasTestDb, okBody, resetDb, seedTopology, testPrisma } from "./helpers";

// Runs only when TEST_DATABASE_URL points at a migrated throwaway database:
//   docker compose up -d postgres
//   docker compose exec -T postgres createdb -U woodside woodside_test || true
//   DATABASE_URL="postgresql://woodside:woodside@localhost:5432/woodside_test?schema=public" npx prisma migrate deploy
//   TEST_DATABASE_URL="postgresql://woodside:woodside@localhost:5432/woodside_test?schema=public" npm run test:integration
describe.skipIf(!hasTestDb)("runFeedSync (integration)", () => {
  let prisma: PrismaClient;

  beforeEach(async () => {
    prisma = testPrisma();
    await resetDb(prisma);
  });
  afterAll(async () => {
    await prisma?.$disconnect();
  });

  it("individual Airbnb feed -> one CONFIRMED + one BLOCKED on room 1; re-run is idempotent", async () => {
    const { listingIds, roomIds } = await seedTopology(prisma);
    const listingId = listingIds["abnb-1"]!;
    const deps = { prisma, fetchImpl: boundFixtureFetch(okBody(fixture("airbnb-individual.ics"))) };

    const first = await runFeedSync(listingId, null, deps);
    expect(first).toMatchObject({ ok: true, changes: 2 });

    const rows = await prisma.reservation.findMany({ where: { sourceListingId: listingId }, orderBy: { startDate: "asc" } });
    expect(rows).toHaveLength(2);
    expect(rows.every((r) => r.roomId === roomIds["room-1"])).toBe(true);
    expect(rows.map((r) => r.status).sort()).toEqual(["BLOCKED", "CONFIRMED"]);

    const second = await runFeedSync(listingId, null, deps);
    expect(second.changes).toBe(0);
    expect(await prisma.reservation.count({ where: { sourceListingId: listingId } })).toBe(2);
  });

  it("detects a cancellation when an event disappears from the feed", async () => {
    const { listingIds } = await seedTopology(prisma);
    const listingId = listingIds["abnb-1"]!;

    await runFeedSync(listingId, null, { prisma, fetchImpl: boundFixtureFetch(okBody(fixture("airbnb-individual.ics"))) });
    // next fetch: only the cancelled reservation remains; the block vanished
    await runFeedSync(listingId, null, { prisma, fetchImpl: boundFixtureFetch(okBody(fixture("cancelled.ics"))) });

    const rows = await prisma.reservation.findMany({ where: { sourceListingId: listingId } });
    const byUid = Object.fromEntries(rows.map((r) => [r.externalUid, r]));
    expect(byUid["1a2b3c-airbnb-res-0001@airbnb.com"]?.status).toBe("CANCELLED");
    expect(byUid["1a2b3c-airbnb-blk-0002@airbnb.com"]?.status).toBe("CANCELLED"); // disappeared
  });

  it("Entire Lodge event fans out to all 5 rooms with a shared group id", async () => {
    const { listingIds } = await seedTopology(prisma);
    const listingId = listingIds["abnb-lodge"]!;

    await runFeedSync(listingId, null, { prisma, fetchImpl: boundFixtureFetch(okBody(fixture("airbnb-entire-lodge.ics"))) });

    const rows = await prisma.reservation.findMany({ where: { sourceListingId: listingId } });
    expect(rows).toHaveLength(5);
    expect(new Set(rows.map((r) => r.roomId)).size).toBe(5);
    expect(new Set(rows.map((r) => r.sourceEventGroupId)).size).toBe(1);
  });

  it("2BR Suite allocates the 2 least-contended pool rooms (provisional)", async () => {
    const { listingIds, roomIds } = await seedTopology(prisma);

    // Pre-load contention: a Booking.com reservation on room 1 overlapping the suite dates.
    await runFeedSync(listingIds["bk-1"]!, null, {
      prisma,
      fetchImpl: boundFixtureFetch(
        okBody(
          [
            "BEGIN:VCALENDAR",
            "VERSION:2.0",
            "PRODID:-//Booking.com//EN",
            "BEGIN:VEVENT",
            "UID:bk-clash@booking.com",
            "DTSTART;VALUE=DATE:20260305",
            "DTEND;VALUE=DATE:20260310",
            "SUMMARY:Reserved",
            "END:VEVENT",
            "END:VCALENDAR",
          ].join("\n"),
        ),
      ),
    });

    await runFeedSync(listingIds["abnb-suite"]!, null, {
      prisma,
      fetchImpl: boundFixtureFetch(okBody(fixture("airbnb-2br-suite.ics"))),
    });

    const alloc = await prisma.pooledAllocation.findFirst();
    expect(alloc?.status).toBe("PROVISIONAL");
    expect(alloc?.allocatedRoomIds).toHaveLength(2);
    // room 1 is contended -> skipped; rooms 2 & 3 are the least-contended pair
    expect(alloc?.allocatedRoomIds).toEqual([roomIds["room-2"], roomIds["room-3"]]);

    const childRows = await prisma.reservation.findMany({ where: { sourceListingId: listingIds["abnb-suite"] } });
    expect(childRows).toHaveLength(2);
    expect(childRows.every((r) => r.pooledAllocationId === alloc?.id)).toBe(true);
    expect(childRows.every((r) => r.allocationStatus === "PROVISIONAL")).toBe(true);
  });

  it("holds back cancellations when the feed looks truncated", async () => {
    const { listingIds } = await seedTopology(prisma);
    const listingId = listingIds["bk-1"]!;

    // Seed a larger prior state so the guard has a baseline.
    const many = [
      "BEGIN:VCALENDAR\nVERSION:2.0\nPRODID:x",
      ...Array.from({ length: 8 }, (_, i) =>
        [
          "BEGIN:VEVENT",
          `UID:seed-${i}@booking.com`,
          `DTSTART;VALUE=DATE:2026050${i + 1}`,
          `DTEND;VALUE=DATE:2026050${i + 2}`,
          "SUMMARY:CLOSED - Not available",
          "END:VEVENT",
        ].join("\n"),
      ),
      "END:VCALENDAR",
    ].join("\n");
    await runFeedSync(listingId, null, { prisma, fetchImpl: boundFixtureFetch(okBody(many)) });
    expect(await prisma.reservation.count({ where: { sourceListingId: listingId, status: { not: "CANCELLED" } } })).toBe(8);

    // Next fetch returns almost nothing.
    const tiny = "BEGIN:VCALENDAR\nVERSION:2.0\nPRODID:x\nBEGIN:VEVENT\nUID:seed-0@booking.com\nDTSTART;VALUE=DATE:20260501\nDTEND;VALUE=DATE:20260502\nSUMMARY:CLOSED - Not available\nEND:VEVENT\nEND:VCALENDAR";
    await runFeedSync(listingId, null, { prisma, fetchImpl: boundFixtureFetch(okBody(tiny)) });

    expect(await prisma.reservation.count({ where: { sourceListingId: listingId, status: { not: "CANCELLED" } } })).toBe(8);
    expect(await prisma.syncEvent.count({ where: { type: "FEED_TRUNCATED" } })).toBeGreaterThan(0);
    expect(await prisma.notification.count()).toBeGreaterThan(0);
  });
});
