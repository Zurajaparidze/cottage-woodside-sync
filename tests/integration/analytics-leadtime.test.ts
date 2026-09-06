import { afterAll, beforeEach, describe, expect, it } from "vitest";
import type { PrismaClient } from "@prisma/client";
import { computeLeadTime } from "@/domain/analytics/leadTime";
import { LEAD_TIME_MIN_COVERAGE } from "@/domain/analytics/config";
import { hasTestDb, plusDays, resetDb, seedTopology, testPrisma } from "./helpers";

/**
 * Lead time is publishable ONLY when a real creation timestamp
 * (`Reservation.icalCreatedAt`) covers enough of the upcoming reservations.
 * Otherwise the module must say so, not guess.
 */
describe.skipIf(!hasTestDb)("lead-time analytics (integration)", () => {
  let prisma: PrismaClient;
  beforeEach(async () => {
    prisma = testPrisma();
    await resetDb(prisma);
  });
  afterAll(async () => {
    await prisma?.$disconnect();
  });

  const mkRes = (roomId: string, listingId: string, startOffset: number, createdDaysBefore: number | null, uid: string) =>
    prisma.reservation.create({
      data: {
        roomId,
        source: "AIRBNB",
        sourceListingId: listingId,
        externalUid: uid,
        sourceEventGroupId: uid,
        startDate: new Date(`${plusDays(startOffset)}T00:00:00Z`),
        endDate: new Date(`${plusDays(startOffset + 3)}T00:00:00Z`),
        status: "CONFIRMED",
        fingerprint: `fp-${uid}`,
        allocationStatus: "NOT_APPLICABLE",
        icalCreatedAt:
          createdDaysBefore === null ? null : new Date(`${plusDays(startOffset - createdDaysBefore)}T12:00:00Z`),
      },
    });

  it("reports unavailable when there are no upcoming guest reservations", async () => {
    await seedTopology(prisma);
    const lt = await computeLeadTime(prisma, { now: new Date(`${plusDays(0)}T09:00:00Z`) });
    expect(lt.available).toBe(false);
    expect(lt.reason).toMatch(/no upcoming guest reservations/i);
  });

  it("reports unavailable (with the reason + coverage) when creation timestamps are too sparse", async () => {
    const { roomIds, listingIds } = await seedTopology(prisma);
    // 4 upcoming reservations, only 1 with a creation date -> 25% coverage, below the threshold
    await mkRes(roomIds["room-1"]!, listingIds["abnb-1"]!, 10, 20, "lt-a");
    await mkRes(roomIds["room-2"]!, listingIds["abnb-2"]!, 12, null, "lt-b");
    await mkRes(roomIds["room-3"]!, listingIds["abnb-3"]!, 14, null, "lt-c");
    await mkRes(roomIds["room-4"]!, listingIds["abnb-4"]!, 16, null, "lt-d");

    const lt = await computeLeadTime(prisma, { now: new Date(`${plusDays(0)}T09:00:00Z`) });
    expect(lt.available).toBe(false);
    expect(lt.reason).toMatch(/creation dates are missing/i);
    expect(lt.coverage).toBeCloseTo(0.25, 5);
    expect(LEAD_TIME_MIN_COVERAGE).toBe(0.6);
  });

  it("publishes the distribution + median when coverage is sufficient", async () => {
    const { roomIds, listingIds } = await seedTopology(prisma);
    // 5 upcoming, all with creation dates: lead times 5, 12, 25, 40, 70 days
    await mkRes(roomIds["room-1"]!, listingIds["abnb-1"]!, 10, 5, "ltd-a");
    await mkRes(roomIds["room-2"]!, listingIds["abnb-2"]!, 12, 12, "ltd-b");
    await mkRes(roomIds["room-3"]!, listingIds["abnb-3"]!, 30, 25, "ltd-c");
    await mkRes(roomIds["room-4"]!, listingIds["abnb-4"]!, 45, 40, "ltd-d");
    await mkRes(roomIds["room-5"]!, listingIds["abnb-5"]!, 80, 70, "ltd-e");

    const lt = await computeLeadTime(prisma, { now: new Date(`${plusDays(0)}T09:00:00Z`) });
    expect(lt.available).toBe(true);
    expect(lt.coverage).toBe(1);
    expect(lt.sampleSize).toBe(5);
    expect(lt.medianDays).toBe(25); // middle of [5,12,25,40,70]
    const byLabel = Object.fromEntries(lt.buckets!.map((b) => [b.label, b.count]));
    expect(byLabel["0–7d"]).toBe(1); // 5
    expect(byLabel["8–14d"]).toBe(1); // 12
    expect(byLabel["15–30d"]).toBe(1); // 25
    expect(byLabel["31–60d"]).toBe(1); // 40
    expect(byLabel["61–90d"]).toBe(1); // 70
    expect(lt.buckets!.reduce((n, b) => n + b.count, 0)).toBe(5);
  });
});
