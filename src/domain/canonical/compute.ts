import type { BlockReason } from "@prisma/client";
import { eachDayIso, shiftIso } from "@/lib/dates";

export interface CanonReservation {
  id: string;
  source: "AIRBNB" | "BOOKING" | "MANUAL";
  status: "CONFIRMED" | "BLOCKED" | "UNKNOWN"; // CANCELLED and echo-suppressed rows are excluded upstream
  startDate: string; // YYYY-MM-DD, inclusive
  endDate: string; // YYYY-MM-DD, exclusive
}

export interface CanonConfig {
  bufferDaysBefore: number;
  bufferDaysAfter: number;
  unknownStatusBlocks: boolean;
  conflictWidensBlocks: boolean;
}

export interface CanonDay {
  date: string;
  reason: BlockReason;
  primaryReservationId: string | null;
  contributingCount: number;
}

// Priority order from the brief §12: confirmed reservation > manual block > imported block > unknown.
const RANK: Record<BlockReason, number> = { RESERVATION: 3, MANUAL: 2, IMPORTED_BLOCK: 1, UNKNOWN: 0 };

function reasonFor(r: CanonReservation): BlockReason {
  if (r.source === "MANUAL") return "MANUAL";
  if (r.status === "CONFIRMED") return "RESERVATION";
  if (r.status === "BLOCKED") return "IMPORTED_BLOCK";
  return "UNKNOWN";
}

interface Contribution {
  reason: BlockReason;
  resId: string | null;
  resStart: string;
}

/**
 * Fold one room's reservations (+ manual blocks, which are reservations with
 * source MANUAL) and any open-conflict ranges into blocked days. A day is blocked
 * if anything covers it; its `reason` is the highest-priority contributor, and
 * `primaryReservationId` is that contributor (ties: earliest start, then id).
 * Confirmed guest bookings are widened by the configured buffer days.
 */
export function computeRoomCanonical(
  reservations: CanonReservation[],
  openConflictRanges: { startDate: string; endDate: string }[],
  cfg: CanonConfig,
  window: { startDate: string; endDate: string },
): CanonDay[] {
  const byDate = new Map<string, Contribution[]>();
  const add = (date: string, c: Contribution): void => {
    if (date < window.startDate || date >= window.endDate) return;
    const list = byDate.get(date);
    if (list) list.push(c);
    else byDate.set(date, [c]);
  };

  for (const r of reservations) {
    if (r.status === "UNKNOWN" && !cfg.unknownStatusBlocks) continue;
    const reason = reasonFor(r);
    const isGuestBooking = r.source !== "MANUAL" && r.status === "CONFIRMED";
    const from = isGuestBooking ? shiftIso(r.startDate, -cfg.bufferDaysBefore) : r.startDate;
    const to = isGuestBooking ? shiftIso(r.endDate, cfg.bufferDaysAfter) : r.endDate;
    for (const day of eachDayIso(from, to)) add(day, { reason, resId: r.id, resStart: r.startDate });
  }

  if (cfg.conflictWidensBlocks) {
    for (const c of openConflictRanges) {
      for (const day of eachDayIso(c.startDate, c.endDate)) {
        add(day, { reason: "IMPORTED_BLOCK", resId: null, resStart: c.startDate });
      }
    }
  }

  return [...byDate.entries()]
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([date, cs]) => {
      const best = [...cs].sort(
        (x, y) =>
          RANK[y.reason] - RANK[x.reason] ||
          (x.resStart < y.resStart ? -1 : x.resStart > y.resStart ? 1 : 0) ||
          (x.resId ?? "").localeCompare(y.resId ?? ""),
      )[0]!;
      const realCount = cs.filter((c) => c.resId !== null).length;
      return {
        date,
        reason: best.reason,
        primaryReservationId: best.resId,
        contributingCount: realCount || cs.length,
      };
    });
}
