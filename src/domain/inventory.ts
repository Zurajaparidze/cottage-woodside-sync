import type { PrismaClient } from "@prisma/client";
import { eachDayIso, isoFromDb, toDbDate } from "@/lib/dates";

/**
 * Property-wide sellable-room count, per day.
 *
 * `availableCount` = total physical rooms minus however many have a canonical
 * `AvailabilityBlock` that day, for any reason — a CONFIRMED guest reservation
 * (individual, Entire Lodge fan-out, or pool-allocated 2BR Suite room), a manual
 * block, or an ambiguous imported/unknown status. All of them already keep the
 * room off every outbound feed (see outbound/generate.ts), so none of them are
 * actually sellable that day. The `occupiedBy.category` on each room in the
 * breakdown is what distinguishes *why* — a real reservation vs. a manual block
 * vs. an ambiguous status — without affecting the count itself.
 */

export type OccupancyCategory =
  | "INDIVIDUAL"
  | "ENTIRE_LODGE"
  | "POOL_SUITE"
  | "MANUAL_BLOCK"
  | "IMPORTED_BLOCK"
  | "UNKNOWN";

export interface RoomOccupancy {
  roomId: string;
  roomName: string;
  occupiedBy: {
    category: OccupancyCategory;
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
    const roomsOut: RoomOccupancy[] = rooms.map((room) => {
      const block = forDay?.get(room.id);
      if (!block) return { roomId: room.id, roomName: room.name, occupiedBy: null };

      return {
        roomId: room.id,
        roomName: room.name,
        occupiedBy: {
          category: categorize(block),
          reservationId: block.primaryReservation?.id ?? null,
          source: block.primaryReservation?.source ?? null,
          listingId: block.primaryReservation?.sourceListing?.id ?? null,
          listingName: block.primaryReservation?.sourceListing?.listingName ?? null,
        },
      };
    });

    const availableCount = rooms.length - (forDay?.size ?? 0);
    return { date, availableCount, soldOut: availableCount <= 0, rooms: roomsOut };
  });

  return { timezone, totalRooms: rooms.length, from: range.from, to: range.to, days };
}
