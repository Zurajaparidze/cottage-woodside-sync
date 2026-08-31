import { NextResponse, type NextRequest } from "next/server";
import { prisma } from "@/lib/prisma";
import { isoFromDb, shiftIso, toDbDate, todayIso } from "@/lib/dates";
import { coalesceBlockedDays } from "@/domain/canonical/ranges";
import { requireApiUser, isAuthFailure } from "@/lib/session";

export const dynamic = "force-dynamic";

const ISO_RE = /^\d{4}-\d{2}-\d{2}$/;

export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const auth = await requireApiUser();
  if (isAuthFailure(auth)) return auth;
  const { id } = await ctx.params;

  const room = await prisma.room.findUnique({
    where: { id },
    include: { listingRooms: { include: { listing: { select: { id: true, platform: true, listingName: true } } } } },
  });
  if (!room) return NextResponse.json({ error: "room not found" }, { status: 404 });

  const cfg = await prisma.propertyConfig.findFirst();
  const tz = cfg?.timezone ?? "Asia/Tbilisi";

  const sp = req.nextUrl.searchParams;
  const from = sp.get("from") ?? todayIso(tz);
  const to = sp.get("to") ?? shiftIso(from, 365);
  if (!ISO_RE.test(from) || !ISO_RE.test(to) || to <= from) {
    return NextResponse.json({ error: "invalid from/to (YYYY-MM-DD, to > from)" }, { status: 400 });
  }

  const blocks = await prisma.availabilityBlock.findMany({
    where: { roomId: id, date: { gte: toDbDate(from), lt: toDbDate(to) } },
    orderBy: { date: "asc" },
    select: { date: true, reason: true, primaryReservationId: true },
  });

  return NextResponse.json({
    roomId: id,
    roomName: room.name,
    from,
    to,
    timezone: tz,
    listings: room.listingRooms.map((lr) => ({
      id: lr.listing.id,
      platform: lr.listing.platform,
      name: lr.listing.listingName,
    })),
    blockedRanges: coalesceBlockedDays(
      blocks.map((b) => ({
        date: isoFromDb(b.date),
        reason: b.reason,
        primaryReservationId: b.primaryReservationId,
      })),
    ),
    generatedAt: new Date().toISOString(),
  });
}
