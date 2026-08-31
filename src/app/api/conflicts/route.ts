import { NextResponse, type NextRequest } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireApiUser, isAuthFailure } from "@/lib/session";
import { isoFromDb } from "@/lib/dates";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const auth = await requireApiUser();
  if (isAuthFailure(auth)) return auth;

  const status = req.nextUrl.searchParams.get("status");
  const where = status === "all" ? {} : { status: "OPEN" as const };

  const conflicts = await prisma.conflict.findMany({
    where,
    orderBy: { detectedAt: "desc" },
    take: 200,
    include: {
      room: { select: { id: true, name: true } },
      reservationA: {
        include: { sourceListing: { select: { listingName: true, platform: true } } },
      },
      reservationB: {
        include: { sourceListing: { select: { listingName: true, platform: true } } },
      },
    },
  });

  const shape = (
    r: (typeof conflicts)[number]["reservationA"],
  ): Record<string, unknown> => ({
    id: r.id,
    source: r.source,
    listing: r.sourceListing?.listingName ?? (r.source === "MANUAL" ? "Manual block" : null),
    platform: r.sourceListing?.platform ?? null,
    externalUid: r.externalUid,
    startDate: isoFromDb(r.startDate),
    endDate: isoFromDb(r.endDate),
    status: r.status,
    summary: r.summary,
    firstSeenAt: r.firstSeenAt,
  });

  return NextResponse.json({
    conflicts: conflicts.map((c) => ({
      id: c.id,
      status: c.status,
      room: c.room,
      overlapStart: isoFromDb(c.overlapStart),
      overlapEnd: isoFromDb(c.overlapEnd),
      detectedAt: c.detectedAt,
      resolvedAt: c.resolvedAt,
      note: c.note,
      a: shape(c.reservationA),
      b: shape(c.reservationB),
    })),
  });
}
