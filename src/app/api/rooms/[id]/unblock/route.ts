import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireApiUser, isAuthFailure } from "@/lib/session";
import { finalizeCanonical } from "@/domain/canonical/finalize";

export const dynamic = "force-dynamic";

const schema = z.object({ reservationId: z.string().min(1) });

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

  const row = await prisma.reservation.findFirst({
    where: { id: body.reservationId, roomId, source: "MANUAL" },
  });
  if (!row) return NextResponse.json({ error: "manual block not found on this room" }, { status: 404 });

  await prisma.reservation.update({
    where: { id: row.id },
    data: { status: "CANCELLED", cancelledAt: new Date() },
  });

  const finalize = await finalizeCanonical(prisma, [roomId]);
  return NextResponse.json({ ok: true, finalize });
}
