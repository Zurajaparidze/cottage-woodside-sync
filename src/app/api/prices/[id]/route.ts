import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireApiUser, isAuthFailure } from "@/lib/session";
import { toDbDate } from "@/lib/dates";

export const dynamic = "force-dynamic";
const ISO = /^\d{4}-\d{2}-\d{2}$/;

const patchSchema = z.object({
  amountMinor: z.number().int().min(1).max(100_000_00).optional(),
  startDate: z.string().regex(ISO).optional(),
  endDate: z.string().regex(ISO).optional(),
  note: z.string().max(300).nullable().optional(),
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

  const existing = await prisma.roomPrice.findUnique({ where: { id } });
  if (!existing) return NextResponse.json({ error: "price not found" }, { status: 404 });

  const isOverride = existing.startDate !== null;
  const data: Record<string, unknown> = {};
  if (body.amountMinor !== undefined) data.amountMinor = body.amountMinor;
  if (body.note !== undefined) data.note = body.note;
  if (isOverride && (body.startDate || body.endDate)) {
    const start = body.startDate ?? existing.startDate!.toISOString().slice(0, 10);
    const end = body.endDate ?? existing.endDate!.toISOString().slice(0, 10);
    if (end <= start) return NextResponse.json({ error: "endDate must be after startDate" }, { status: 400 });
    data.startDate = toDbDate(start);
    data.endDate = toDbDate(end);
  }

  const price = await prisma.roomPrice.update({ where: { id }, data });
  return NextResponse.json({ price: { id: price.id } });
}

export async function DELETE(_req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const auth = await requireApiUser();
  if (isAuthFailure(auth)) return auth;
  const { id } = await ctx.params;
  await prisma.roomPrice.delete({ where: { id } }).catch(() => null);
  return NextResponse.json({ ok: true });
}
