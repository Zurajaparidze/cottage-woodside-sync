import { randomBytes } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireApiUser, isAuthFailure } from "@/lib/session";
import { prepareIcalUrl } from "@/lib/icalUrl";
import { SsrfBlockedError } from "@/lib/net/ssrf";

export const dynamic = "force-dynamic";

export async function GET() {
  const auth = await requireApiUser();
  if (isAuthFailure(auth)) return auth;

  const listings = await prisma.listingMapping.findMany({
    orderBy: [{ platform: "asc" }, { createdAt: "asc" }],
    include: {
      feedState: true,
      generatedFeed: { select: { generatedAt: true, ranges: true, etag: true } },
      listingRooms: { include: { room: { select: { id: true, name: true, slug: true } } } },
    },
  });

  return NextResponse.json({
    listings: listings.map((l) => ({
      id: l.id,
      platform: l.platform,
      kind: l.kind,
      listingName: l.listingName,
      allocationMode: l.allocationMode,
      poolUnitsPerBooking: l.poolUnitsPerBooking,
      isActive: l.isActive,
      urlHint: l.icalImportUrlHint,
      outboundToken: l.outboundToken,
      rooms: l.listingRooms.map((lr) => lr.room),
      feed: l.feedState && {
        lastFetchAt: l.feedState.lastFetchAt,
        lastSuccessAt: l.feedState.lastSuccessAt,
        nextFetchAt: l.feedState.nextFetchAt,
        consecutiveFailures: l.feedState.consecutiveFailures,
        lastError: l.feedState.lastError,
        lastEventCount: l.feedState.lastEventCount,
      },
      outbound: l.generatedFeed && {
        generatedAt: l.generatedFeed.generatedAt,
        rangeCount: Array.isArray(l.generatedFeed.ranges) ? l.generatedFeed.ranges.length : 0,
      },
    })),
  });
}

const createSchema = z.object({
  platform: z.enum(["AIRBNB", "BOOKING"]),
  kind: z.enum(["AIRBNB_INDIVIDUAL", "AIRBNB_COMBINED", "BOOKING_ROOMTYPE"]),
  listingName: z.string().min(1).max(160),
  allocationMode: z.enum(["FIXED", "POOL"]).default("FIXED"),
  poolUnitsPerBooking: z.number().int().positive().nullable().optional(),
  roomIds: z.array(z.string().min(1)).min(1),
  icalImportUrl: z.string().url(),
});

export async function POST(req: NextRequest) {
  const auth = await requireApiUser();
  if (isAuthFailure(auth)) return auth;

  let body: z.infer<typeof createSchema>;
  try {
    body = createSchema.parse(await req.json());
  } catch (err) {
    return NextResponse.json({ error: err instanceof z.ZodError ? err.issues : "invalid body" }, { status: 400 });
  }
  if (body.allocationMode === "POOL" && !body.poolUnitsPerBooking) {
    return NextResponse.json({ error: "poolUnitsPerBooking is required for a POOL listing" }, { status: 400 });
  }

  const rooms = await prisma.room.findMany({ where: { id: { in: body.roomIds } }, select: { id: true } });
  if (rooms.length !== body.roomIds.length) {
    return NextResponse.json({ error: "one or more roomIds do not exist" }, { status: 400 });
  }

  let sealed;
  try {
    sealed = await prepareIcalUrl(body.icalImportUrl);
  } catch (err) {
    if (err instanceof SsrfBlockedError) return NextResponse.json({ error: err.message }, { status: 400 });
    throw err;
  }

  const listing = await prisma.listingMapping.create({
    data: {
      platform: body.platform,
      kind: body.kind,
      listingName: body.listingName,
      allocationMode: body.allocationMode,
      poolUnitsPerBooking: body.allocationMode === "POOL" ? (body.poolUnitsPerBooking ?? null) : null,
      outboundToken: randomBytes(32).toString("base64url"),
      ...sealed,
      listingRooms: { create: body.roomIds.map((roomId) => ({ roomId })) },
      feedState: { create: {} },
    },
  });
  return NextResponse.json({ listing: { id: listing.id } }, { status: 201 });
}
