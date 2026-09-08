import { DateTime } from "luxon";
import { ORPHAN_MAX_GAP_NIGHTS } from "./config";
import { resolveRoomPlatformPrices, type PriceRow } from "./price";
import type { SnapshotState, StayFeature } from "./types";

const daysBetween = (fromIso: string, toIso: string): number =>
  Math.round(
    (Date.parse(`${toIso}T00:00:00Z`) - Date.parse(`${fromIso}T00:00:00Z`)) / 86_400_000,
  );

/**
 * Build one feature record per (room, night) over the window from data that
 * already exists: canonical availability state, manual prices, and the day axis.
 * Orphan nights are marked here (a short AVAILABLE run bounded by non-available
 * nights on both sides, same room).
 */
export function buildFeatures(input: {
  today: string;
  rooms: { id: string; name: string }[];
  stayDates: string[]; // sorted ascending, the window
  /** state[roomId][stayDate] */
  stateByRoomDate: Map<string, Map<string, SnapshotState>>;
  priceRows: PriceRow[];
}): StayFeature[] {
  const { today, rooms, stayDates, stateByRoomDate, priceRows } = input;
  const out: StayFeature[] = [];

  for (const room of rooms) {
    const roomStates = stateByRoomDate.get(room.id) ?? new Map<string, SnapshotState>();
    const seq: SnapshotState[] = stayDates.map((d) => roomStates.get(d) ?? "AVAILABLE");

    // mark orphan nights: maximal AVAILABLE runs of length <= ORPHAN_MAX_GAP_NIGHTS
    // that are bounded by a non-AVAILABLE night on BOTH sides (not the window edge).
    const orphan = new Array<boolean>(seq.length).fill(false);
    let i = 0;
    while (i < seq.length) {
      if (seq[i] !== "AVAILABLE") {
        i += 1;
        continue;
      }
      let j = i;
      while (j < seq.length && seq[j] === "AVAILABLE") j += 1;
      const runLen = j - i;
      const boundedBefore = i > 0 && seq[i - 1] !== "AVAILABLE";
      const boundedAfter = j < seq.length && seq[j] !== "AVAILABLE";
      if (runLen <= ORPHAN_MAX_GAP_NIGHTS && boundedBefore && boundedAfter) {
        for (let k = i; k < j; k++) orphan[k] = true;
      }
      i = j;
    }

    for (let idx = 0; idx < stayDates.length; idx++) {
      const stayDate = stayDates[idx]!;
      const dt = DateTime.fromISO(stayDate, { zone: "utc" });
      const prices = resolveRoomPlatformPrices(priceRows, room.id, stayDate);
      out.push({
        roomId: room.id,
        roomName: room.name,
        stayDate,
        dow: dt.weekday,
        isWeekend: dt.weekday === 6 || dt.weekday === 7,
        daysToCheckIn: Math.max(0, daysBetween(today, stayDate)),
        state: seq[idx]!,
        platformPrices: {
          AIRBNB: prices.AIRBNB
            ? { amountMinor: prices.AIRBNB.amountMinor, currency: prices.AIRBNB.currency, source: prices.AIRBNB.source }
            : null,
          BOOKING: prices.BOOKING
            ? { amountMinor: prices.BOOKING.amountMinor, currency: prices.BOOKING.currency, source: prices.BOOKING.source }
            : null,
        },
        isOrphanNight: orphan[idx]!,
      });
    }
  }

  return out;
}
