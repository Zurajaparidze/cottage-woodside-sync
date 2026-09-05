import type { PrismaClient } from "@prisma/client";
import { eachDayIso, isoFromDb, toDbDate } from "@/lib/dates";

/**
 * Property-wide sellable-room count, per day.
 *
 * A room counts against `availableCount` only when we can positively attribute
 * its unavailability: a resolved guest reservation (`RESERVATION` — individual,
 * Entire Lodge, or pool Suite) or a manual block the operator set themselves
 * (`MANUAL`). Ambiguous third-party "not available" / "CLOSED" holds
 * (`IMPORTED_BLOCK`) and unparseable statuses (`UNKNOWN`) are NOT counted:
 * in practice a large share of them are our own outbound feed reflected back
 * by Airbnb/Booking.com in a reshaped date range that defeats the exact-match
 * echo suppression (see outbound/regenerate.ts + ingest/runFeedSync.ts), and
 * counting those was producing false "Sold out" days. They are still reported
 * per room in the breakdown (`occupiedBy.category`) and still keep the room off
 * every outbound feed — they just don't drive the sellable count.
 */

export type OccupancyCategory =
  | "INDIVIDUAL"
  | "ENTIRE_LODGE"
  | "POOL_SUITE"
  | "MANUAL_BLOCK"
  | "IMPORTED_BLOCK"
  | "UNKNOWN";

/** Categories we trust enough to subtract from the sellable-room count. */
function countsAsUnavailable(category: OccupancyCategory): boolean {
  return category === "INDIVIDUAL" || category === "ENTIRE_LODGE" || category === "POOL_SUITE" || category === "MANUAL_BLOCK";
}

export interface RoomOccupancy {
  roomId: string;
  roomName: string;
  occupiedBy: {
    category: OccupancyCategory;
    /** true for a real reservation or a manual block; false for an ambiguous imported/unknown hold. */
    countsAsUnavailable: boolean;
    reservationId: string | null;
    source: "AIRBNB" | "BOOKING" | "MANUAL" | null;
    listingId: string | null;
    listingName: string | null;
  } | null;
}

export interface InventoryDay {
  date: string;
  availableCount: number;
  soldOut: boolean;
  rooms: RoomOccupancy[];
}

export interface InventoryResult {
  timezone: string;
  totalRooms: number;
  from: string;
  to: string;
  days: InventoryDay[];
}

interface BlockRow {
  roomId: string;
  date: Date;
  reason: string;
  primaryReservation: {
    id: string;
    source: "AIRBNB" | "BOOKING" | "MANUAL";
    pooledAllocationId: string | null;
    sourceListing: { id: string; listingName: string; listingRooms: { roomId: string }[] } | null;
  } | null;
}

function categorize(block: BlockRow): OccupancyCategory {
  if (block.reason === "MANUAL") return "MANUAL_BLOCK";
  if (block.reason === "IMPORTED_BLOCK") return "IMPORTED_BLOCK";
  if (block.reason === "UNKNOWN") return "UNKNOWN";
  // RESERVATION: an actual CONFIRMED guest booking, always via an AIRBNB/BOOKING listing.
  const res = block.primaryReservation;
  if (res?.pooledAllocationId) return "POOL_SUITE";
  if ((res?.sourceListing?.listingRooms.length ?? 0) > 1) return "ENTIRE_LODGE";
  return "INDIVIDUAL";
}

export async function buildInventory(
  prisma: PrismaClient,
  range: { from: string; to: string },
): Promise<InventoryResult> {
  const [cfg, rooms] = await Promise.all([
    prisma.propertyConfig.findFirst(),
    prisma.room.findMany({ orderBy: { sortOrder: "asc" } }),
  ]);
  const timezone = cfg?.timezone ?? "Asia/Tbilisi";
  const roomIds = rooms.map((r) => r.id);

  const blocks: BlockRow[] = await prisma.availabilityBlock.findMany({
    where: { roomId: { in: roomIds }, date: { gte: toDbDate(range.from), lt: toDbDate(range.to) } },
    select: {
      roomId: true,
      date: true,
      reason: true,
      primaryReservation: {
        select: {
          id: true,
          source: true,
          pooledAllocationId: true,
          sourceListing: { select: { id: true, listingName: true, listingRooms: { select: { roomId: true } } } },
        },
      },
    },
  });

  const byDate = new Map<string, Map<string, BlockRow>>();
  for (const b of blocks) {
    const iso = isoFromDb(b.date);
    const forDay = byDate.get(iso) ?? new Map<string, BlockRow>();
    forDay.set(b.roomId, b);
    byDate.set(iso, forDay);
  }

  const days: InventoryDay[] = eachDayIso(range.from, range.to).map((date) => {
    const forDay = byDate.get(date);
    let unavailable = 0;
    const roomsOut: RoomOccupancy[] = rooms.map((room) => {
      const block = forDay?.get(room.id);
      if (!block) return { roomId: room.id, roomName: room.name, occupiedBy: null };

      const category = categorize(block);
      const counts = countsAsUnavailable(category);
      if (counts) unavailable += 1;
      return {
        roomId: room.id,
        roomName: room.name,
        occupiedBy: {
          category,
          countsAsUnavailable: counts,
          reservationId: block.primaryReservation?.id ?? null,
          source: block.primaryReservation?.source ?? null,
          listingId: block.primaryReservation?.sourceListing?.id ?? null,
          listingName: block.primaryReservation?.sourceListing?.listingName ?? null,
        },
      };
    });

    const availableCount = rooms.length - unavailable;
    return { date, availableCount, soldOut: availableCount <= 0, rooms: roomsOut };
  });

  return { timezone, totalRooms: rooms.length, from: range.from, to: range.to, days };
}
