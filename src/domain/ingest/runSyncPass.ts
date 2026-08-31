import type { PrismaClient, SyncTrigger } from "@prisma/client";
import { acquireSyncLock, releaseSyncLock } from "@/lib/pgLock";
import { log } from "@/lib/log";
import { finalizeCanonical } from "@/domain/canonical/finalize";
import { runFeedSync } from "./runFeedSync";

export interface SyncPassResult {
  ran: boolean;
  syncRunId?: string;
  feedsAttempted: number;
  feedsSucceeded: number;
  changesDetected: number;
  conflictsDetected?: number;
  skippedReason?: string;
}

async function mapWithConcurrency<T, R>(
  items: T[],
  limit: number,
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  const out = new Array<R>(items.length);
  let cursor = 0;
  const runners = Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, async () => {
    while (cursor < items.length) {
      const i = cursor++;
      out[i] = await fn(items[i]!);
    }
  });
  await Promise.all(runners);
  return out;
}

/**
 * One sync pass. With `listingIds` it syncs exactly those feeds (manual trigger);
 * without, it syncs every active feed whose `nextFetchAt` is due.
 */
export async function runSyncPass(
  prisma: PrismaClient,
  opts: {
    trigger: SyncTrigger;
    listingIds?: string[];
    concurrency?: number;
    useLock?: boolean;
  },
): Promise<SyncPassResult> {
  const useLock = opts.useLock ?? true;

  if (useLock && !(await acquireSyncLock(prisma))) {
    return {
      ran: false,
      feedsAttempted: 0,
      feedsSucceeded: 0,
      changesDetected: 0,
      skippedReason: "another pass holds the sync lock",
    };
  }

  try {
    const now = new Date();
    const listings = await prisma.listingMapping.findMany({
      where: opts.listingIds
        ? { id: { in: opts.listingIds } }
        : { isActive: true, feedState: { nextFetchAt: { lte: now } } },
      select: { id: true },
      orderBy: { createdAt: "asc" },
    });

    if (listings.length === 0) {
      return { ran: true, feedsAttempted: 0, feedsSucceeded: 0, changesDetected: 0 };
    }

    const run = await prisma.syncRun.create({
      data: { trigger: opts.trigger, status: "RUNNING", feedsAttempted: listings.length },
    });

    const summaries = await mapWithConcurrency(listings, opts.concurrency ?? 4, (l) =>
      runFeedSync(l.id, run.id, { prisma }).catch((err) => {
        log("error", "runFeedSync threw", {
          listingId: l.id,
          err: err instanceof Error ? err.message : String(err),
        });
        return { ok: false as const, listingId: l.id, changes: 0, dirtyRoomIds: [] as string[] };
      }),
    );

    const feedsSucceeded = summaries.filter((s) => s.ok).length;
    const changesDetected = summaries.reduce((n, s) => n + s.changes, 0);
    const status =
      feedsSucceeded === listings.length ? "SUCCESS" : feedsSucceeded === 0 ? "FAILED" : "PARTIAL";

    // Canonical availability + conflicts + provisional-pool self-heal, once for
    // every room touched anywhere in this pass.
    const dirtyRoomIds = [...new Set(summaries.flatMap((s) => s.dirtyRoomIds))];
    const fin = dirtyRoomIds.length
      ? await finalizeCanonical(prisma, dirtyRoomIds, { syncRunId: run.id })
      : null;
    const conflictsDetected = fin?.conflictsCreated ?? 0;
    const feedsRegenerated = fin?.feedsRegenerated ?? 0;

    await prisma.syncRun.update({
      where: { id: run.id },
      data: {
        status,
        finishedAt: new Date(),
        feedsSucceeded,
        changesDetected,
        conflictsDetected,
        feedsRegenerated,
      },
    });
    await prisma.syncEvent.create({
      data: {
        syncRunId: run.id,
        level: status === "FAILED" ? "ERROR" : "INFO",
        type: "SYNC_COMPLETE",
        message:
          `pass ${status}: ${feedsSucceeded}/${listings.length} feeds ok, ${changesDetected} change(s), ` +
          `${dirtyRoomIds.length} room(s) recomputed, ${conflictsDetected} new conflict(s), ` +
          `${feedsRegenerated} feed(s) rebuilt` +
          (fin?.poolReallocations ? `, ${fin.poolReallocations} pool reallocation(s)` : ""),
      },
    });

    return {
      ran: true,
      syncRunId: run.id,
      feedsAttempted: listings.length,
      feedsSucceeded,
      changesDetected,
      conflictsDetected,
    };
  } finally {
    if (useLock) await releaseSyncLock(prisma).catch(() => {});
  }
}
