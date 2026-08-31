import { NextResponse, type NextRequest } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireApiUser, isAuthFailure } from "@/lib/session";
import { runSyncPass } from "@/domain/ingest/runSyncPass";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

export async function POST(_req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const auth = await requireApiUser();
  if (isAuthFailure(auth)) return auth;
  const { id } = await ctx.params;

  const listing = await prisma.listingMapping.findUnique({ where: { id }, select: { id: true } });
  if (!listing) return NextResponse.json({ error: "listing not found" }, { status: 404 });

  const result = await runSyncPass(prisma, { trigger: "MANUAL_FEED", listingIds: [id] });
  return NextResponse.json(result, { status: result.ran ? 200 : 409 });
}
