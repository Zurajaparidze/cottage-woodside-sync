import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireApiUser, isAuthFailure } from "@/lib/session";

export const dynamic = "force-dynamic";

const patchSchema = z.object({
  name: z.string().min(1).max(120).optional(),
  description: z.string().max(400).nullable().optional(),
  sortOrder: z.number().int().optional(),
});

export async function PATCH(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const auth = await requireApiUser();
  if (isAuthFailure(auth)) return auth;
  const { id } = await ctx.params;

  let body: z.infer<typeof patchSchema>;
  try {
    body = patchSchema.parse(await req.json());
  } catch {
    return NextResponse.json({ error: "invalid body" }, { status: 400 });
  }

  const room = await prisma.room.update({ where: { id }, data: body }).catch(() => null);
  if (!room) return NextResponse.json({ error: "room not found" }, { status: 404 });
  return NextResponse.json({ room });
}

export async function DELETE(_req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const auth = await requireApiUser();
  if (isAuthFailure(auth)) return auth;
  const { id } = await ctx.params;

  const [mapped, reservations] = await Promise.all([
    prisma.listingRoom.count({ where: { roomId: id } }),
    prisma.reservation.count({ where: { roomId: id, cancelledAt: null } }),
  ]);
  if (mapped > 0) return NextResponse.json({ error: "detach this room from all listings first" }, { status: 409 });
  if (reservations > 0) return NextResponse.json({ error: "room has active reservations" }, { status: 409 });

  await prisma.room.delete({ where: { id } }).catch(() => null);
  return NextResponse.json({ ok: true });
}
