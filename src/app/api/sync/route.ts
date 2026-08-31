import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireApiUser, isAuthFailure } from "@/lib/session";
import { runSyncPass } from "@/domain/ingest/runSyncPass";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/** Manual "Sync All Now" — every active feed, regardless of nextFetchAt. */
export async function POST() {
  const auth = await requireApiUser();
  if (isAuthFailure(auth)) return auth;

  const active = await prisma.listingMapping.findMany({ where: { isActive: true }, select: { id: true } });
  if (active.length === 0) return NextResponse.json({ ran: true, feedsAttempted: 0, feedsSucceeded: 0, changesDetected: 0 });

  const result = await runSyncPass(prisma, {
    trigger: "MANUAL_ALL",
    listingIds: active.map((l) => l.id),
  });
  return NextResponse.json(result, { status: result.ran ? 200 : 409 });
}
