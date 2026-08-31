import { NextResponse, type NextRequest } from "next/server";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { requireApiUser, isAuthFailure } from "@/lib/session";
import { isoFromDb, shiftIso, toDbDate, todayIso } from "@/lib/dates";

export const dynamic = "force-dynamic";
const ISO_RE = /^\d{4}-\d{2}-\d{2}$/;

export async function GET(req: NextRequest) {
  const auth = await requireApiUser();
  if (isAuthFailure(auth)) return auth;

  const cfg = await prisma.propertyConfig.findFirst();
  const tz = cfg?.timezone ?? "Asia/Tbilisi";
  const sp = req.nextUrl.searchParams;
  const from = sp.get("from") ?? shiftIso(todayIso(tz), -7);
  const to = sp.get("to") ?? shiftIso(from, 45);
  if (!ISO_RE.test(from) || !ISO_RE.test(to) || to <= from) {
    return NextResponse.json({ error: "invalid from/to" }, { status: 400 });
  }
  const roomId = sp.get("roomId") || undefined;

  const resWhere: Prisma.ReservationWhereInput = {
    cancelledAt: null,
    isEchoSuppressed: false,
    startDate: { lt: toDbDate(to) },
    endDate: { gt: toDbDate(from) },
  };
  if (roomId) resWhere.roomId = roomId;

  const [rooms, reservations, blocks] = await Promise.all([
    prisma.room.findMany({ orderBy: { sortOrder: "asc" }, select: { id: true, name: true, slug: true, sortOrder: true } }),
    prisma.reservation.findMany({
      where: resWhere,
      orderBy: [{ startDate: "asc" }],
      include: {
        room: { select: { name: true } },
        sourceListing: { select: { listingName: true, platform: true, allocationMode: true } },
      },
    }),
    prisma.availabilityBlock.findMany({
      where: {
        ...(roomId ? { roomId } : {}),
        date: { gte: toDbDate(from), lt: toDbDate(to) },
      },
      select: { roomId: true, date: true, reason: true, primaryReservationId: true, contributingCount: true },
    }),
  ]);

  return NextResponse.json({
    from,
    to,
    timezone: tz,
    rooms,
    events: reservations.map((r) => ({
      id: r.id,
      roomId: r.roomId,
      roomName: r.room.name,
      source: r.source,
      listingName: r.sourceListing?.listingName ?? (r.source === "MANUAL" ? "Manual block" : null),
      platform: r.sourceListing?.platform ?? null,
      allocationMode: r.sourceListing?.allocationMode ?? null,
      sourceEventGroupId: r.sourceEventGroupId,
      pooledAllocationId: r.pooledAllocationId,
      allocationStatus: r.allocationStatus,
      externalUid: r.externalUid,
      startDate: isoFromDb(r.startDate),
      endDate: isoFromDb(r.endDate),
      status: r.status,
      summary: r.summary,
      icalCreatedAt: r.icalCreatedAt,
      icalLastModifiedAt: r.icalLastModifiedAt,
      firstSeenAt: r.firstSeenAt,
      lastSeenAt: r.lastSeenAt,
    })),
    blocks: blocks.map((b) => ({
      roomId: b.roomId,
      date: isoFromDb(b.date),
      reason: b.reason,
      primaryReservationId: b.primaryReservationId,
      contributingCount: b.contributingCount,
    })),
  });
}
