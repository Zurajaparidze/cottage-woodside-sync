import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";

// TODO(phase-6): require an authenticated session.
export async function GET() {
  const rooms = await prisma.room.findMany({
    orderBy: { sortOrder: "asc" },
    include: { listingRooms: { include: { listing: { select: { id: true, platform: true, listingName: true, allocationMode: true } } } } },
  });

  return NextResponse.json({
    rooms: rooms.map((r) => ({
      id: r.id,
      name: r.name,
      slug: r.slug,
      description: r.description,
      sortOrder: r.sortOrder,
      listings: r.listingRooms.map((lr) => ({
        id: lr.listing.id,
        platform: lr.listing.platform,
        name: lr.listing.listingName,
        allocationMode: lr.listing.allocationMode,
      })),
    })),
  });
}
