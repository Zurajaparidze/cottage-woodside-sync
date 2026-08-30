import type { PrismaClient } from "@prisma/client";
import { isoFromDb } from "@/lib/dates";
import { contentionByRoom } from "./contention";
import { allocateLeastContended, shouldReallocate } from "./pool";
import { reservationFingerprint } from "./ids";

/**
 * Re-place PROVISIONAL pooled allocations (the 2BR Suite) whose rooms were
 * affected this pass, but only onto a STRICTLY less-contended set — so a
 * no-change sync never reshuffles. CONFIRMED allocations are never moved.
 * Returns the union of old + new room ids for any allocation that moved.
 */
export async function reallocateProvisionalPools(
  prisma: PrismaClient,
  roomIds: string[],
  syncRunId: string | null,
): Promise<string[]> {
  if (roomIds.length === 0) return [];

  const allocs = await prisma.pooledAllocation.findMany({
    where: {
      status: "PROVISIONAL",
      OR: [{ allocatedRoomIds: { hasSome: roomIds } }, { candidateRoomIds: { hasSome: roomIds } }],
    },
  });

  const newlyDirty = new Set<string>();
  const now = new Date();

  for (const alloc of allocs) {
    if (!alloc.sourceListingId) continue;
    const start = isoFromDb(alloc.startDate);
    const end = isoFromDb(alloc.endDate);

    const contention = await contentionByRoom(prisma, {
      candidateRoomIds: alloc.candidateRoomIds,
      startDate: start,
      endDate: end,
      excludeGroupId: alloc.sourceEventGroupId,
    });
    const candidate = allocateLeastContended({
      candidateRoomIds: alloc.candidateRoomIds,
      requiredCount: alloc.requiredRoomCount,
      contention,
    });
    if (!shouldReallocate(alloc.allocatedRoomIds, candidate, contention)) continue;

    const previous = alloc.allocatedRoomIds;
    const removed = previous.filter((r) => !candidate.includes(r));
    const added = candidate.filter((r) => !previous.includes(r));
    const listingId = alloc.sourceListingId;

    await prisma.$transaction(async (tx) => {
      await tx.pooledAllocation.update({
        where: { id: alloc.id },
        data: { allocatedRoomIds: candidate, allocatedAt: now },
      });

      if (removed.length) {
        await tx.reservation.updateMany({
          where: { pooledAllocationId: alloc.id, roomId: { in: removed }, cancelledAt: null },
          data: { status: "CANCELLED", cancelledAt: now },
        });
      }

      for (const roomId of added) {
        await tx.reservation.upsert({
          where: {
            sourceListingId_externalUid_roomId: {
              sourceListingId: listingId,
              externalUid: alloc.externalUid,
              roomId,
            },
          },
          create: {
            roomId,
            source: "AIRBNB",
            sourceListingId: listingId,
            externalUid: alloc.externalUid,
            sourceEventGroupId: alloc.sourceEventGroupId,
            pooledAllocationId: alloc.id,
            allocationStatus: "PROVISIONAL",
            startDate: alloc.startDate,
            endDate: alloc.endDate,
            status: "CONFIRMED",
            fingerprint: reservationFingerprint(roomId, start, end),
            firstSeenAt: now,
            lastSeenAt: now,
          },
          update: {
            pooledAllocationId: alloc.id,
            allocationStatus: "PROVISIONAL",
            status: "CONFIRMED",
            cancelledAt: null,
            startDate: alloc.startDate,
            endDate: alloc.endDate,
            fingerprint: reservationFingerprint(roomId, start, end),
            lastSeenAt: now,
          },
        });
      }

      await tx.syncEvent.create({
        data: {
          syncRunId,
          level: "INFO",
          type: "POOL_REALLOCATED",
          message: `2BR Suite ${alloc.externalUid} moved to [${candidate.join(", ")}] (was [${previous.join(", ")}])`,
        },
      });
      await tx.notification.create({
        data: {
          kind: "POOL_REALLOCATED",
          level: "INFO",
          title: "2-Bedroom Suite rooms reassigned",
          body: `Provisional allocation moved to the least-contended rooms: [${candidate.join(", ")}].`,
        },
      });
    });

    [...previous, ...candidate].forEach((r) => newlyDirty.add(r));
  }

  return [...newlyDirty];
}
