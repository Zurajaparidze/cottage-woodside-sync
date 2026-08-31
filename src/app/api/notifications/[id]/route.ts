import { NextResponse, type NextRequest } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireApiUser, isAuthFailure } from "@/lib/session";

export const dynamic = "force-dynamic";

export async function PATCH(_req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const auth = await requireApiUser();
  if (isAuthFailure(auth)) return auth;
  const { id } = await ctx.params;

  const n = await prisma.notification
    .update({ where: { id }, data: { readAt: new Date() } })
    .catch(() => null);
  if (!n) return NextResponse.json({ error: "notification not found" }, { status: 404 });
  return NextResponse.json({ ok: true });
}
