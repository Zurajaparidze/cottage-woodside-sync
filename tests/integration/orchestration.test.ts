import { afterAll, beforeEach, describe, expect, it } from "vitest";
import type { PrismaClient } from "@prisma/client";
import { runSyncPass } from "@/domain/ingest/runSyncPass";
import { buildOverview } from "@/domain/overview";
import { acquireSyncLock, releaseSyncLock } from "@/lib/pgLock";
import { runFeedSync } from "@/domain/ingest/runFeedSync";
import { finalizeCanonical } from "@/domain/canonical/finalize";
import { boundFixtureFetch, hasTestDb, icalWith, okBody, plusDays, resetDb, seedTopology, testPrisma } from "./helpers";

describe.skipIf(!hasTestDb)("runSyncPass + buildOverview (integration)", () => {
  let prisma: PrismaClient;
  beforeEach(async () => {
    prisma = testPrisma();
    await resetDb(prisma);
  });
  afterAll(async () => {
    await prisma?.$disconnect();
  });

  it("runSyncPass records a SyncRun, an event, and releases the lock", async () => {
    const { listingIds } = await seedTopology(prisma);
    const ids = Object.values(listingIds);

    // Seed placeholder URLs are unreachable in tests -> the pass fails every feed,
    // which still exercises orchestration, SyncRun bookkeeping and the lock.
    const res = await runSyncPass(prisma, { trigger: "MANUAL_ALL", listingIds: ids });
    expect(res.ran).toBe(true);
    expect(res.feedsAttempted).toBe(ids.length);

    const run = await prisma.syncRun.findFirstOrThrow({ orderBy: { startedAt: "desc" } });
    expect(run.status).toBe("FAILED");
    expect(run.feedsAttempted).toBe(ids.length);
    expect(await prisma.syncEvent.count({ where: { syncRunId: run.id, type: "SYNC_COMPLETE" } })).toBe(1);

    const lock = await prisma.syncLock.findUnique({ where: { id: 1 } });
    expect(lock?.holder).toBeNull();
  });

  it("runSyncPass is skipped while the lock is held elsewhere", async () => {
    await seedTopology(prisma);
    const held = await acquireSyncLock(prisma, "someone-else");
    expect(held).toBe(true);
    try {
      const res = await runSyncPass(prisma, { trigger: "SCHEDULED" });
      expect(res.ran).toBe(false);
      expect(res.skippedReason).toMatch(/lock/);
    } finally {
      await releaseSyncLock(prisma, "someone-else");
    }
  });

  it("buildOverview rolls health up from listings to rooms", async () => {
    const { listingIds, roomIds } = await seedTopology(prisma);

    // one clean sync on the Booking.com Room 5 feed
    await runFeedSync(listingIds["bk-5"]!, null, {
      prisma,
      fetchImpl: boundFixtureFetch(okBody(icalWith({ uid: "ok5@b", start: plusDays(10), end: plusDays(12), prodid: "-//Booking.com//EN" }))),
    });
    await finalizeCanonical(prisma, [roomIds["room-5"]!]);

    const ov = await buildOverview(prisma);
    expect(ov.rooms).toHaveLength(5);
    expect(ov.listings.length).toBeGreaterThanOrEqual(12);

    // the feed that synced OK is healthy; one that never has is a warning
    const bk5 = ov.listings.find((l) => l.id === listingIds["bk-5"])!;
    const abnb5 = ov.listings.find((l) => l.id === listingIds["abnb-5"])!;
    expect(bk5.health).toBe("ok");
    expect(abnb5.health).toBe("warn");

    // room 5 rolls up to the worst of its covering listings -> warn (abnb-5 never synced)
    const room5 = ov.rooms.find((r) => r.id === roomIds["room-5"])!;
    expect(room5.health).toBe("warn");
    expect(room5.listingIds).toEqual(expect.arrayContaining([listingIds["bk-5"], listingIds["abnb-5"]]));
  });
});
