import { hostname } from "node:os";
import { randomBytes } from "node:crypto";
import type { PrismaClient } from "@prisma/client";

/**
 * Single-row cross-process lock for a sync pass, stored in the SyncLock table.
 * More reliable than a Postgres advisory lock, which can leak when Prisma routes
 * lock and unlock to different pooled connections. A crashed holder is reclaimed
 * after SYNC_LOCK_STALE_MS.
 */
export const SYNC_LOCK_STALE_MS = 10 * 60 * 1000;

export const thisHolderId = `${hostname()}:${process.pid}:${randomBytes(4).toString("hex")}`;

export async function acquireSyncLock(
  prisma: PrismaClient,
  holder: string = thisHolderId,
): Promise<boolean> {
  await prisma.syncLock.upsert({ where: { id: 1 }, create: { id: 1 }, update: {} });
  const staleBefore = new Date(Date.now() - SYNC_LOCK_STALE_MS);
  const res = await prisma.syncLock.updateMany({
    where: { id: 1, OR: [{ holder: null }, { acquiredAt: { lt: staleBefore } }] },
    data: { holder, acquiredAt: new Date() },
  });
  return res.count === 1;
}

export async function releaseSyncLock(
  prisma: PrismaClient,
  holder: string = thisHolderId,
): Promise<void> {
  await prisma.syncLock.updateMany({
    where: { id: 1, holder },
    data: { holder: null, acquiredAt: null },
  });
}
