import type { PrismaClient } from "@prisma/client";
import { isoFromDb } from "@/lib/dates";

export interface PriceRow {
  id: string;
  roomId: string;
  amountMinor: number;
  startDate: string | null; // YYYY-MM-DD; null => base
  endDate: string | null; // YYYY-MM-DD exclusive; null => base
  updatedAt: Date;
  note: string | null;
}

export interface ResolvedPrice {
  amountMinor: number;
  source: "override" | "base";
  priceRowId: string;
}

/** All RoomPrice rows, normalised to ISO dates. */
export async function loadPriceRows(prisma: PrismaClient): Promise<PriceRow[]> {
  const rows = await prisma.roomPrice.findMany({ orderBy: { updatedAt: "asc" } });
  return rows.map((r) => ({
    id: r.id,
    roomId: r.roomId,
    amountMinor: r.amountMinor,
    startDate: r.startDate ? isoFromDb(r.startDate) : null,
    endDate: r.endDate ? isoFromDb(r.endDate) : null,
    updatedAt: r.updatedAt,
    note: r.note,
  }));
}

/**
 * Current manual price for one room on one night, or null when none is set.
 * A dated override ([startDate, endDate)) beats the base; overlapping overrides
 * resolve to the most-recently-updated one. Never inferred from iCal.
 */
export function resolveRoomPrice(rows: PriceRow[], roomId: string, dateIso: string): ResolvedPrice | null {
  const forRoom = rows.filter((r) => r.roomId === roomId);

  const overrides = forRoom.filter(
    (r) => r.startDate !== null && r.endDate !== null && r.startDate <= dateIso && dateIso < r.endDate,
  );
  if (overrides.length > 0) {
    const best = overrides.reduce((a, b) => (b.updatedAt.getTime() >= a.updatedAt.getTime() ? b : a));
    return { amountMinor: best.amountMinor, source: "override", priceRowId: best.id };
  }

  const base = forRoom.find((r) => r.startDate === null && r.endDate === null);
  if (base) return { amountMinor: base.amountMinor, source: "base", priceRowId: base.id };

  return null;
}
