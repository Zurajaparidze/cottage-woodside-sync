import { createHash, randomUUID } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireApiUser, isAuthFailure } from "@/lib/session";
import { toDbDate } from "@/lib/dates";
import { finalizeCanonical } from "@/domain/canonical/finalize";

export const dynamic = "force-dynamic";

const schema = z.object({
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  reason: z.string().max(200).optional(),
});

const fp = (roomId: string, s: string, e: string): string =>
  createHash("sha256").update(`${roomId} ${s} ${e}`).digest("hex");

export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const auth = await requireApiUser();
  if (isAuthFailure(auth)) return auth;
  const { id: roomId } = await ctx.params;

  let body: z.infer<typeof schema>;
  try {
    body = schema.parse(await req.json());
  } catch {
    return NextResponse.json({ error: "invalid body" }, { status: 400 });
  }
  if (body.endDate <= body.startDate) {
    return NextResponse.json({ error: "endDate must be after startDate" }, { status: 400 });
  }

  const room = await prisma.room.findUnique({ where: { id: roomId }, select: { id: true } });
  if (!room) return NextResponse.json({ error: "room not found" }, { status: 404 });

  const uid = `manual:${randomUUID()}`;
  const reservation = await prisma.reservation.create({
    data: {
      roomId,
      source: "MANUAL",
      sourceListingId: null,
      externalUid: uid,
      sourceEventGroupId: uid,
      startDate: toDbDate(body.startDate),
      endDate: toDbDate(body.endDate),
      status: "BLOCKED",
      summary: body.reason ?? "Manual block",
      fingerprint: fp(roomId, body.startDate, body.endDate),
      allocationStatus: "NOT_APPLICABLE",
    },
  });

  const finalize = await finalizeCanonical(prisma, [roomId]);
  return NextResponse.json({ reservation, finalize }, { status: 201 });
}
