import { randomBytes } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireApiUser, isAuthFailure } from "@/lib/session";
import { prepareIcalUrl } from "@/lib/icalUrl";
import { SsrfBlockedError } from "@/lib/net/ssrf";

export const dynamic = "force-dynamic";

const patchSchema = z.object({
  listingName: z.string().min(1).max(160).optional(),
  kind: z.enum(["AIRBNB_INDIVIDUAL", "AIRBNB_COMBINED", "BOOKING_ROOMTYPE"]).optional(),
  allocationMode: z.enum(["FIXED", "POOL"]).optional(),
  poolUnitsPerBooking: z.number().int().positive().nullable().optional(),
  isActive: z.boolean().optional(),
  roomIds: z.array(z.string().min(1)).min(1).optional(),
  icalImportUrl: z.string().url().optional(),
  rotateToken: z.boolean().optional(),
});

export async function PATCH(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const auth = await requireApiUser();
  if (isAuthFailure(auth)) return auth;
  const { id } = await ctx.params;

  const current = await prisma.listingMapping.findUnique({ where: { id } });
  if (!current) return NextResponse.json({ error: "listing not found" }, { status: 404 });

  let body: z.infer<typeof patchSchema>;
  try {
    body = patchSchema.parse(await req.json());
  } catch (err) {
    return NextResponse.json({ error: err instanceof z.ZodError ? err.issues : "invalid body" }, { status: 400 });
  }

  const data: Record<string, unknown> = {};
  if (body.listingName !== undefined) data.listingName = body.listingName;
  if (body.kind !== undefined) data.kind = body.kind;
  if (body.isActive !== undefined) data.isActive = body.isActive;
  if (body.allocationMode !== undefined) data.allocationMode = body.allocationMode;
  if (body.poolUnitsPerBooking !== undefined) data.poolUnitsPerBooking = body.poolUnitsPerBooking;
  if (body.rotateToken) data.outboundToken = randomBytes(32).toString("base64url");

  if (body.icalImportUrl) {
    try {
      Object.assign(data, await prepareIcalUrl(body.icalImportUrl));
    } catch (err) {
      if (err instanceof SsrfBlockedError) return NextResponse.json({ error: err.message }, { status: 400 });
      throw err;
    }
    // force a full re-fetch on next sync
    await prisma.feedState.updateMany({
      where: { listingId: id },
      data: { lastEtag: null, lastModified: null, lastBodyHash: null, lastEventCount: null, consecutiveFailures: 0, lastError: null, nextFetchAt: new Date() },
    });
  }

  if (body.roomIds) {
    const rooms = await prisma.room.findMany({ where: { id: { in: body.roomIds } }, select: { id: true } });
    if (rooms.length !== body.roomIds.length) {
      return NextResponse.json({ error: "one or more roomIds do not exist" }, { status: 400 });
    }
    await prisma.$transaction([
      prisma.listingRoom.deleteMany({ where: { listingId: id } }),
      prisma.listingRoom.createMany({ data: body.roomIds.map((roomId) => ({ listingId: id, roomId })) }),
    ]);
  }

  const listing = await prisma.listingMapping.update({ where: { id }, data });
  return NextResponse.json({ listing: { id: listing.id, outboundToken: listing.outboundToken } });
}

export async function DELETE(_req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const auth = await requireApiUser();
  if (isAuthFailure(auth)) return auth;
  const { id } = await ctx.params;

  const active = await prisma.reservation.count({ where: { sourceListingId: id, cancelledAt: null } });
  if (active > 0) {
    return NextResponse.json({ error: "listing has active reservations — deactivate it instead" }, { status: 409 });
  }
  await prisma.listingMapping.delete({ where: { id } }).catch(() => null);
  return NextResponse.json({ ok: true });
}
