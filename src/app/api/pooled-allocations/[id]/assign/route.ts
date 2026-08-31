import { createHash } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireApiUser, isAuthFailure } from "@/lib/session";
import { isoFromDb } from "@/lib/dates";
import { finalizeCanonical } from "@/domain/canonical/finalize";

export const dynamic = "force-dynamic";

const schema = z.object({ roomIds: z.array(z.string().min(1)).min(1) });
const fp = (roomId: string, s: string, e: string): string =>
  createHash("sha256").update(`${roomId} ${s} ${e}`).digest("hex");

/** Manual room override for a 2BR Suite booking (§14 decision 1). */
export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const auth = await requireApiUser();
  if (isAuthFailure(auth)) return auth;
  const { id } = await ctx.params;
  const { userId } = auth;

  let body: z.infer<typeof schema>;
  try {
    body = schema.parse(await req.json());
  } catch {
    return NextResponse.json({ error: "invalid body" }, { status: 400 });
  }

  const alloc = await prisma.pooledAllocation.findUnique({ where: { id } });
  if (!alloc || !alloc.sourceListingId) {
    return NextResponse.json({ error: "pooled allocation not found" }, { status: 404 });
  }
  if (alloc.status === "CANCELLED") {
    return NextResponse.json({ error: "allocation is cancelled" }, { status: 409 });
  }
  const chosen = [...new Set(body.roomIds)];
  if (chosen.length !== alloc.requiredRoomCount) {
    return NextResponse.json(
      { error: `exactly ${alloc.requiredRoomCount} rooms required` },
      { status: 400 },
    );
  }
  if (!chosen.every((r) => alloc.candidateRoomIds.includes(r))) {
    return NextResponse.json({ error: "rooms must be within this listing's candidate pool" }, { status: 400 });
  }

  const start = isoFromDb(alloc.startDate);
  const end = isoFromDb(alloc.endDate);
  const previous = alloc.allocatedRoomIds;
  const removed = previous.filter((r) => !chosen.includes(r));
  const added = chosen.filter((r) => !previous.includes(r));
  const listingId = alloc.sourceListingId;
  const now = new Date();

  await prisma.$transaction(async (tx) => {
    await tx.pooledAllocation.update({
      where: { id },
      data: {
        allocatedRoomIds: chosen,
        status: "CONFIRMED",
        strategy: "MANUAL",
        allocatedAt: now,
        allocatedByUserId: userId,
      },
    });
    if (removed.length) {
      await tx.reservation.updateMany({
        where: { pooledAllocationId: id, roomId: { in: removed }, cancelledAt: null },
        data: { status: "CANCELLED", cancelledAt: now },
      });
    }
    for (const roomId of added) {
      await tx.reservation.upsert({
        where: {
          sourceListingId_externalUid_roomId: { sourceListingId: listingId, externalUid: alloc.externalUid, roomId },
        },
        create: {
          roomId,
          source: "AIRBNB",
          sourceListingId: listingId,
          externalUid: alloc.externalUid,
          sourceEventGroupId: alloc.sourceEventGroupId,
          pooledAllocationId: id,
          allocationStatus: "CONFIRMED",
          startDate: alloc.startDate,
          endDate: alloc.endDate,
          status: "CONFIRMED",
          fingerprint: fp(roomId, start, end),
          firstSeenAt: now,
          lastSeenAt: now,
        },
        update: {
          pooledAllocationId: id,
          allocationStatus: "CONFIRMED",
          status: "CONFIRMED",
          cancelledAt: null,
          startDate: alloc.startDate,
          endDate: alloc.endDate,
          fingerprint: fp(roomId, start, end),
          lastSeenAt: now,
        },
      });
    }
    await tx.reservation.updateMany({
      where: { pooledAllocationId: id, roomId: { in: chosen }, cancelledAt: null },
      data: { allocationStatus: "CONFIRMED" },
    });
  });

  const finalize = await finalizeCanonical(prisma, [...new Set([...previous, ...chosen])]);
  return NextResponse.json({ ok: true, allocatedRoomIds: chosen, finalize });
}
