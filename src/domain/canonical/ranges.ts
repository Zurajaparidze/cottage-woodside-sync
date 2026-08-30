import { shiftIso } from "@/lib/dates";

export interface BlockedRange {
  startDate: string;
  endDate: string; // exclusive
  reason: string;
  primaryReservationId: string | null;
}

/**
 * Merge a sorted list of blocked days into contiguous ranges, breaking on a gap
 * or a change of reason / primary reservation.
 */
export function coalesceBlockedDays(
  days: { date: string; reason: string; primaryReservationId: string | null }[],
): BlockedRange[] {
  const out: BlockedRange[] = [];
  for (const d of days) {
    const last = out[out.length - 1];
    if (
      last &&
      last.endDate === d.date &&
      last.reason === d.reason &&
      last.primaryReservationId === d.primaryReservationId
    ) {
      last.endDate = shiftIso(d.date, 1);
    } else {
      out.push({
        startDate: d.date,
        endDate: shiftIso(d.date, 1),
        reason: d.reason,
        primaryReservationId: d.primaryReservationId,
      });
    }
  }
  return out;
}
