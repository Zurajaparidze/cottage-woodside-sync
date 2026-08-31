import { NextResponse, type NextRequest } from "next/server";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { requireApiUser, isAuthFailure } from "@/lib/session";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const auth = await requireApiUser();
  if (isAuthFailure(auth)) return auth;

  const sp = req.nextUrl.searchParams;
  const runId = sp.get("runId");
  const listingId = sp.get("listingId");
  const level = sp.get("level");
  const type = sp.get("type");
  const limit = Math.min(500, Math.max(1, Number(sp.get("limit") ?? 200)));
  const before = sp.get("before"); // ISO createdAt cursor

  const where: Prisma.SyncEventWhereInput = {};
  if (runId) where.syncRunId = runId;
  if (listingId) where.listingId = listingId;
  if (level) where.level = level as Prisma.SyncEventWhereInput["level"];
  if (type) where.type = type;
  if (before) where.createdAt = { lt: new Date(before) };

  const [runs, events] = await Promise.all([
    prisma.syncRun.findMany({ orderBy: { startedAt: "desc" }, take: 40 }),
    prisma.syncEvent.findMany({ where, orderBy: { createdAt: "desc" }, take: limit + 1 }),
  ]);

  const hasMore = events.length > limit;
  const page = hasMore ? events.slice(0, limit) : events;

  return NextResponse.json({
    runs,
    events: page,
    nextBefore: hasMore ? page[page.length - 1]?.createdAt.toISOString() : null,
  });
}
