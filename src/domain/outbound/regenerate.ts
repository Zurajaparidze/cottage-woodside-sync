import { createHash } from "node:crypto";
import type { Prisma, PrismaClient } from "@prisma/client";
import { generateListingIcs } from "./generate";

const fp = (roomId: string, start: string, end: string): string =>
  createHash("sha256").update(`${roomId} ${start} ${end}`).digest("hex");

/**
 * Regenerate one listing's outbound feed, persist it, and keep
 * FeedFingerprint.emittedToListingIds in sync so that a block we emit — once the
 * other platform re-imports and re-exports it — is recognised as our own echo
 * rather than a new reservation.
 */
export async function regenerateListingFeed(
  prisma: PrismaClient,
  listingId: string,
  syncRunId: string | null,
): Promise<{ rangeCount: number; changed: boolean }> {
  const feed = await generateListingIcs(prisma, listingId);

  const existing = await prisma.generatedFeed.findUnique({ where: { listingId } });
  const changed = !existing || existing.etag !== feed.etag;

  await prisma.generatedFeed.upsert({
    where: { listingId },
    create: {
      listingId,
      body: feed.body,
      ranges: feed.ranges as unknown as Prisma.InputJsonValue,
      etag: feed.etag,
    },
    update: {
      body: feed.body,
      ranges: feed.ranges as unknown as Prisma.InputJsonValue,
      etag: feed.etag,
      generatedAt: new Date(),
    },
  });

  // Desired set of (room, range) fingerprints this listing currently emits.
  const desired = new Set<string>();
  for (const range of feed.ranges) {
    for (const roomId of feed.coverageRoomIds) desired.add(fp(roomId, range.start, range.end));
  }

  // Drop this listing from fingerprints it no longer emits.
  const stale = await prisma.feedFingerprint.findMany({
    where: { emittedToListingIds: { has: listingId } },
    select: { id: true, fingerprint: true, emittedToListingIds: true },
  });
  for (const row of stale) {
    if (desired.has(row.fingerprint)) continue;
    const next = row.emittedToListingIds.filter((id) => id !== listingId);
    await prisma.feedFingerprint.update({
      where: { id: row.id },
      data: { emittedToListingIds: next, active: next.length > 0 ? undefined : false },
    });
  }

  // Add this listing to the fingerprints it now emits (create if missing).
  for (const f of desired) {
    const row = await prisma.feedFingerprint.findUnique({
      where: { fingerprint: f },
      select: { id: true, emittedToListingIds: true },
    });
    if (row) {
      if (!row.emittedToListingIds.includes(listingId)) {
        await prisma.feedFingerprint.update({
          where: { id: row.id },
          data: { emittedToListingIds: { push: listingId }, active: true },
        });
      }
      continue;
    }
    await prisma.feedFingerprint
      .create({
        data: {
          fingerprint: f,
          originSource: "AIRBNB",
          originListingId: null,
          originExternalUid: `emitted:${f}`,
          canonicalGroupId: `emitted:${f}`,
          emittedToListingIds: [listingId],
          active: true,
          firstEmittedAt: new Date(),
        },
      })
      .catch(async () => {
        // lost a race to create it — add ourselves to the now-existing row
        await prisma.feedFingerprint.updateMany({
          where: { fingerprint: f, NOT: { emittedToListingIds: { has: listingId } } },
          data: { emittedToListingIds: { push: listingId }, active: true },
        });
      });
  }

  await prisma.syncEvent.create({
    data: {
      syncRunId,
      listingId,
      level: "INFO",
      type: "FEED_REGENERATED",
      message: `outbound feed rebuilt: ${feed.ranges.length} blocked range(s)${changed ? "" : " (unchanged)"}`,
    },
  });

  return { rangeCount: feed.ranges.length, changed };
}
