import type { PrismaClient } from "@prisma/client";
import { rangesOverlap, toDbDate, isoFromDb } from "@/lib/dates";

/**
 * roomId -> count of active, non-echo reservations from OTHER source-event groups
 * that overlap [startDate, endDate). Used to place / re-place a pooled allocation.
 */
export async function contentionByRoom(
  prisma: Pick<PrismaClient, "reservation">,
  args: { candidateRoomIds: string[]; startDate: string; endDate: string; excludeGroupId: string },
): Promise<Map<string, number>> {
  const rows = await prisma.reservation.findMany({
    where: {
      roomId: { in: args.candidateRoomIds },
      isEchoSuppressed: false,
      cancelledAt: null,
      status: { in: ["CONFIRMED", "BLOCKED", "UNKNOWN"] },
      sourceEventGroupId: { not: args.excludeGroupId },
      startDate: { lt: toDbDate(args.endDate) },
      endDate: { gt: toDbDate(args.startDate) },
    },
    select: { roomId: true, startDate: true, endDate: true },
  });

  const counts = new Map<string, number>();
  for (const id of args.candidateRoomIds) counts.set(id, 0);
  for (const r of rows) {
    if (rangesOverlap(isoFromDb(r.startDate), isoFromDb(r.endDate), args.startDate, args.endDate)) {
      counts.set(r.roomId, (counts.get(r.roomId) ?? 0) + 1);
    }
  }
  return counts;
}
