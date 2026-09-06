import { NextResponse, type NextRequest } from "next/server";
import { prisma } from "@/lib/prisma";
import { rateLimit } from "@/lib/rateLimit";
import { generateListingIcs } from "@/domain/outbound/generate";
import type { Prisma } from "@prisma/client";

export const dynamic = "force-dynamic";

const PLATFORMS: Record<string, "AIRBNB" | "BOOKING"> = { airbnb: "AIRBNB", booking: "BOOKING" };

const RATE_LIMIT = 120;
const RATE_WINDOW_MS = 5 * 60_000;

// Served for every valid feed URL while PropertyConfig.outboundSyncEnabled is
// false: a well-formed, empty (fully-available) calendar. Nothing internal is
// consulted, so no canonical block can ever leak out.
const PAUSED_BODY = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//woodside-sync//outbound-paused//EN", "CALSCALE:GREGORIAN", "END:VCALENDAR"].join("\r\n") + "\r\n";
const PAUSED_ETAG = '"outbound-paused"';
const PAUSED_LAST_MODIFIED = new Date(0).toUTCString();

export async function GET(
  req: NextRequest,
  ctx: { params: Promise<{ platform: string; token: string }> },
) {
  const { platform, token: rawToken } = await ctx.params;
  const expectedPlatform = PLATFORMS[platform];
  const token = rawToken.replace(/\.ics$/i, "");

  if (!expectedPlatform) return notFound();

  const gate = rateLimit(`ical:${token}`, RATE_LIMIT, RATE_WINDOW_MS);
  if (!gate.ok) {
    return new NextResponse("rate limited", {
      status: 429,
      headers: { "Retry-After": String(Math.ceil(gate.retryAfterMs / 1000)) },
    });
  }

  const listing = await prisma.listingMapping.findUnique({
    where: { outboundToken: token },
    select: { id: true, platform: true, isActive: true },
  });
  if (!listing || listing.platform !== expectedPlatform) return notFound();

  // Safety switch: while outbound sync is paused, every valid feed URL serves an
  // empty (fully-available) calendar. Canonical state is never consulted.
  const cfg = await prisma.propertyConfig.findFirst({ select: { outboundSyncEnabled: true } });
  if (!cfg?.outboundSyncEnabled) {
    if (req.headers.get("if-none-match") === PAUSED_ETAG) {
      return new NextResponse(null, { status: 304, headers: { ETag: PAUSED_ETAG } });
    }
    return new NextResponse(PAUSED_BODY, {
      status: 200,
      headers: {
        "Content-Type": "text/calendar; charset=utf-8",
        "Cache-Control": "no-cache, must-revalidate",
        ETag: PAUSED_ETAG,
        "Last-Modified": PAUSED_LAST_MODIFIED,
        "Content-Disposition": 'inline; filename="woodside.ics"',
        "X-Outbound-Sync": "paused",
      },
    });
  }

  let feed = await prisma.generatedFeed.findUnique({
    where: { listingId: listing.id },
    select: { body: true, etag: true, generatedAt: true },
  });

  // First request before the listing has ever been finalised: build it now.
  if (!feed) {
    const built = await generateListingIcs(prisma, listing.id);
    await prisma.generatedFeed.upsert({
      where: { listingId: listing.id },
      create: {
        listingId: listing.id,
        body: built.body,
        ranges: built.ranges as unknown as Prisma.InputJsonValue,
        etag: built.etag,
      },
      update: {},
    });
    feed = { body: built.body, etag: built.etag, generatedAt: new Date() };
  }

  const quoted = `"${feed.etag}"`;
  if (req.headers.get("if-none-match") === quoted) {
    return new NextResponse(null, { status: 304, headers: { ETag: quoted } });
  }

  return new NextResponse(feed.body, {
    status: 200,
    headers: {
      "Content-Type": "text/calendar; charset=utf-8",
      "Cache-Control": "no-cache, must-revalidate",
      ETag: quoted,
      "Last-Modified": feed.generatedAt.toUTCString(),
      "Content-Disposition": 'inline; filename="woodside.ics"',
    },
  });
}

function notFound(): NextResponse {
  return new NextResponse("not found", { status: 404 });
}
