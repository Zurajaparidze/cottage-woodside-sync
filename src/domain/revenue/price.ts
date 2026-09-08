import type { Platform, PrismaClient } from "@prisma/client";
import { isoFromDb } from "@/lib/dates";

/** The two channels priced independently. Airbnb and Booking.com prices are
 *  separate numbers in separate currencies — never converted or combined. */
export const PRICE_PLATFORMS = ["AIRBNB", "BOOKING"] as const satisfies readonly Platform[];

export interface PriceRow {
  id: string;
  roomId: string;
  platform: Platform;
  currency: string;
  amountMinor: number;
  startDate: string | null; // YYYY-MM-DD; null => base
  endDate: string | null; // YYYY-MM-DD exclusive; null => base
  updatedAt: Date;
  note: string | null;
}

export interface ResolvedPrice {
  amountMinor: number;
  currency: string;
  source: "override" | "base";
  priceRowId: string;
}

/** All RoomPrice rows, normalised to ISO dates. */
export async function loadPriceRows(prisma: PrismaClient): Promise<PriceRow[]> {
  const rows = await prisma.roomPrice.findMany({ orderBy: { updatedAt: "asc" } });
  return rows.map((r) => ({
    id: r.id,
    roomId: r.roomId,
    platform: r.platform,
    currency: r.currency,
    amountMinor: r.amountMinor,
    startDate: r.startDate ? isoFromDb(r.startDate) : null,
    endDate: r.endDate ? isoFromDb(r.endDate) : null,
    updatedAt: r.updatedAt,
    note: r.note,
  }));
}

/**
 * Current manual price for one room on one night ON ONE PLATFORM, or null when
 * none is set for that platform. A dated override ([startDate, endDate)) beats
 * the base; overlapping overrides resolve to the most-recently-updated one.
 * Rows for the OTHER platform are ignored entirely — the two are never mixed.
 */
export function resolveRoomPrice(
  rows: PriceRow[],
  roomId: string,
  platform: Platform,
  dateIso: string,
): ResolvedPrice | null {
  const forRoom = rows.filter((r) => r.roomId === roomId && r.platform === platform);

  const overrides = forRoom.filter(
    (r) => r.startDate !== null && r.endDate !== null && r.startDate <= dateIso && dateIso < r.endDate,
  );
  if (overrides.length > 0) {
    const best = overrides.reduce((a, b) => (b.updatedAt.getTime() >= a.updatedAt.getTime() ? b : a));
    return { amountMinor: best.amountMinor, currency: best.currency, source: "override", priceRowId: best.id };
  }

  const base = forRoom.find((r) => r.startDate === null && r.endDate === null);
  if (base) return { amountMinor: base.amountMinor, currency: base.currency, source: "base", priceRowId: base.id };

  return null;
}

/** The resolved price for every platform on one (room, night) — each entry independent. */
export function resolveRoomPlatformPrices(
  rows: PriceRow[],
  roomId: string,
  dateIso: string,
): Record<Platform, ResolvedPrice | null> {
  const out = {} as Record<Platform, ResolvedPrice | null>;
  for (const p of PRICE_PLATFORMS) out[p] = resolveRoomPrice(rows, roomId, p, dateIso);
  return out;
}
