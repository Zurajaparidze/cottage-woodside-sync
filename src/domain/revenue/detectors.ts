import {
  LAST_MINUTE_DAYS,
  PRICE_INCONSISTENCY_PCT,
  STRONG_PACE_LOOKAHEAD_DAYS,
  STRONG_PACE_OCCUPANCY_FLOOR_PCT,
  WEAK_DEMAND_LOOKAHEAD_DAYS,
  WEAK_DEMAND_OCCUPANCY_CEIL_PCT,
} from "./config";
import { formatMoney, signed } from "./money";
import { shiftIso } from "@/lib/dates";
import type { DeferredDetector, Opportunity, StayFeature, RevenueContext } from "./types";

const clamp01 = (n: number): number => Math.max(0, Math.min(1, n));

interface Run {
  roomId: string;
  roomName: string;
  start: string;
  endExclusive: string;
  minDaysToCheckIn: number;
  maxDaysToCheckIn: number;
}

/**
 * Contiguous AVAILABLE runs for one room, clipped to days-to-check-in in
 * `[fromDays, toDays]`: only the portion of a run inside the detector's lookahead
 * band is returned, so a long empty stretch never produces a 100-night
 * recommendation and the bands for different detectors don't overlap.
 */
function availableRuns(features: StayFeature[], fromDays: number, toDays: number): Run[] {
  const byRoom = new Map<string, StayFeature[]>();
  for (const f of features) (byRoom.get(f.roomId) ?? byRoom.set(f.roomId, []).get(f.roomId)!).push(f);

  const runs: Run[] = [];
  for (const [, list] of byRoom) {
    list.sort((a, b) => (a.stayDate < b.stayDate ? -1 : 1));
    let i = 0;
    while (i < list.length) {
      if (list[i]!.state !== "AVAILABLE") {
        i += 1;
        continue;
      }
      let j = i;
      while (j < list.length && list[j]!.state === "AVAILABLE") j += 1;
      // clip [i, j) to the nights whose daysToCheckIn is in [fromDays, toDays]
      let s = i;
      while (s < j && (list[s]!.daysToCheckIn < fromDays || list[s]!.daysToCheckIn > toDays)) s += 1;
      let e = s;
      while (e < j && list[e]!.daysToCheckIn >= fromDays && list[e]!.daysToCheckIn <= toDays) e += 1;
      if (s < e) {
        const first = list[s]!;
        const last = list[e - 1]!;
        runs.push({
          roomId: first.roomId,
          roomName: first.roomName,
          start: first.stayDate,
          endExclusive: shiftIso(last.stayDate, 1),
          minDaysToCheckIn: first.daysToCheckIn,
          maxDaysToCheckIn: last.daysToCheckIn,
        });
      }
      i = j;
    }
  }
  return runs;
}

/**
 * Deterministic opportunity detection. Only the four honestly-computable types
 * (plus strong-own-pace) exist. "Underpriced vs market" and "high market demand"
 * are NOT here — they need competitor / demand-signal data (Phase 3–4) and are
 * reported as deferred by the engine, not implemented-returning-null.
 */
export function detectOpportunities(
  features: StayFeature[],
  ctx: RevenueContext,
): { opportunities: Opportunity[]; limited: DeferredDetector[] } {
  const opportunities: Opportunity[] = [];
  const limited: DeferredDetector[] = [];
  const occ30 = ctx.occupancyPct.d30;
  const pace7 = ctx.paceNet.d7;

  // ── orphan nights (pure calendar fact, no demand data needed) ──
  const byRoomOrphan = new Map<string, StayFeature[]>();
  for (const f of features) {
    if (f.isOrphanNight) (byRoomOrphan.get(f.roomId) ?? byRoomOrphan.set(f.roomId, []).get(f.roomId)!).push(f);
  }
  for (const [, list] of byRoomOrphan) {
    list.sort((a, b) => (a.stayDate < b.stayDate ? -1 : 1));
    let i = 0;
    while (i < list.length) {
      let j = i;
      while (j < list.length && Date.parse(`${list[j]!.stayDate}T00:00:00Z`) === Date.parse(`${list[i]!.stayDate}T00:00:00Z`) + (j - i) * 86_400_000) {
        j += 1;
      }
      const first = list[i]!;
      const gap = j - i;
      opportunities.push({
        detector: "orphan_night",
        kind: "DECREASE_PRICE",
        roomId: first.roomId,
        roomName: first.roomName,
        stayDateStart: first.stayDate,
        stayDateEnd: shiftIso(list[j - 1]!.stayDate, 1),
        magnitude: 1,
        evidence: { gapNights: gap, orphan: true },
        reasonParts: [
          `${first.roomName}: a ${gap}-night gap (${first.stayDate}${gap > 1 ? ` – ${list[j - 1]!.stayDate}` : ""}) sits isolated between booked / blocked nights — hard to sell at the normal rate.`,
        ],
      });
      i = j;
    }
  }

  // ── weak demand (needs the property's own booking pace) ──
  if (ctx.paceInsufficientHistory || pace7 === null) {
    limited.push({
      detector: "weak_demand",
      reason: `needs booking-pace history to judge demand against the property's own trend — have ${ctx.snapshotHistoryDays} day(s) of snapshots`,
    });
  } else if (occ30 <= WEAK_DEMAND_OCCUPANCY_CEIL_PCT && pace7 <= 0) {
    const magnitude = clamp01((WEAK_DEMAND_OCCUPANCY_CEIL_PCT - occ30) / WEAK_DEMAND_OCCUPANCY_CEIL_PCT);
    for (const run of availableRuns(features, LAST_MINUTE_DAYS + 1, WEAK_DEMAND_LOOKAHEAD_DAYS)) {
      opportunities.push({
        detector: "weak_demand",
        kind: "DECREASE_PRICE",
        roomId: run.roomId,
        roomName: run.roomName,
        stayDateStart: run.start,
        stayDateEnd: run.endExclusive,
        magnitude,
        evidence: { occupancyPct30: occ30, paceNet7: pace7, ceilPct: WEAK_DEMAND_OCCUPANCY_CEIL_PCT },
        reasonParts: [
          `Next-30-day occupancy is ${occ30}% (at/below the ${WEAK_DEMAND_OCCUPANCY_CEIL_PCT}% soft floor) and 7-day booking pace is ${signed(pace7)} room-nights — demand is running behind the property's own recent trend.`,
        ],
      });
    }
  }

  // ── last-minute unsold inventory ──
  {
    const occLow = occ30 <= WEAK_DEMAND_OCCUPANCY_CEIL_PCT;
    const paceWeak = pace7 !== null && pace7 <= 0;
    if (occLow || paceWeak) {
      for (const run of availableRuns(features, 0, LAST_MINUTE_DAYS)) {
        const magnitude = clamp01((LAST_MINUTE_DAYS - run.minDaysToCheckIn) / LAST_MINUTE_DAYS);
        const parts = [
          `${run.roomName}: ${run.minDaysToCheckIn} day(s) to check-in and still open (${run.start}${run.endExclusive > shiftIso(run.start, 1) ? ` – ${shiftIso(run.endExclusive, -1)}` : ""}).`,
        ];
        const evidence: Opportunity["evidence"] = {
          daysToCheckIn: run.minDaysToCheckIn,
          lastMinuteDays: LAST_MINUTE_DAYS,
          occupancyPct30: occ30,
        };
        if (occLow) parts.push(`Next-30-day occupancy is ${occ30}%.`);
        if (paceWeak && pace7 !== null) {
          parts.push(`7-day booking pace is ${signed(pace7)} room-nights.`);
          evidence.paceNet7 = pace7;
        }
        opportunities.push({
          detector: "last_minute",
          kind: "DECREASE_PRICE",
          roomId: run.roomId,
          roomName: run.roomName,
          stayDateStart: run.start,
          stayDateEnd: run.endExclusive,
          magnitude,
          evidence,
          reasonParts: parts,
        });
      }
    }
  }

  // ── strong OWN pace (property's own momentum — NOT market demand) ──
  if (ctx.paceInsufficientHistory || pace7 === null) {
    limited.push({
      detector: "strong_own_pace",
      reason: `needs booking-pace history to confirm upward momentum — have ${ctx.snapshotHistoryDays} day(s) of snapshots`,
    });
  } else if (occ30 >= STRONG_PACE_OCCUPANCY_FLOOR_PCT && pace7 > 0) {
    const magnitude = clamp01((occ30 - STRONG_PACE_OCCUPANCY_FLOOR_PCT) / (100 - STRONG_PACE_OCCUPANCY_FLOOR_PCT));
    for (const run of availableRuns(features, 7, STRONG_PACE_LOOKAHEAD_DAYS)) {
      opportunities.push({
        detector: "strong_own_pace",
        kind: "INCREASE_PRICE",
        roomId: run.roomId,
        roomName: run.roomName,
        stayDateStart: run.start,
        stayDateEnd: run.endExclusive,
        magnitude,
        evidence: { occupancyPct30: occ30, paceNet7: pace7, floorPct: STRONG_PACE_OCCUPANCY_FLOOR_PCT },
        reasonParts: [
          `The property's OWN next-30-day occupancy is ${occ30}% and 7-day booking pace is ${signed(pace7)} room-nights — this still-open night may support a higher rate.`,
          `This is the property's own booking momentum, not market data (competitor / demand signals are Phase 3–4).`,
        ],
      });
    }
  }

  // ── price inconsistency across adjacent comparable priced nights ──
  {
    const byRoom = new Map<string, StayFeature[]>();
    for (const f of features) (byRoom.get(f.roomId) ?? byRoom.set(f.roomId, []).get(f.roomId)!).push(f);
    for (const [, list] of byRoom) {
      list.sort((a, b) => (a.stayDate < b.stayDate ? -1 : 1));
      for (let k = 0; k + 1 < list.length; k++) {
        const a = list[k]!;
        const b = list[k + 1]!;
        if (Date.parse(`${b.stayDate}T00:00:00Z`) !== Date.parse(`${a.stayDate}T00:00:00Z`) + 86_400_000) continue;
        if (a.currentAmountMinor == null || b.currentAmountMinor == null) continue; // needs real manual prices
        if (a.isWeekend !== b.isWeekend) continue; // not comparable
        if (a.state !== "AVAILABLE" || b.state !== "AVAILABLE") continue;
        const lo = Math.min(a.currentAmountMinor, b.currentAmountMinor);
        const hi = Math.max(a.currentAmountMinor, b.currentAmountMinor);
        const pct = Math.round(((hi - lo) / lo) * 100);
        if (pct <= PRICE_INCONSISTENCY_PCT) continue;
        opportunities.push({
          detector: "price_inconsistency",
          kind: "INVESTIGATE",
          roomId: a.roomId,
          roomName: a.roomName,
          stayDateStart: a.stayDate,
          stayDateEnd: shiftIso(b.stayDate, 1),
          magnitude: clamp01((pct - PRICE_INCONSISTENCY_PCT) / PRICE_INCONSISTENCY_PCT),
          evidence: {
            priceMinorA: a.currentAmountMinor,
            priceMinorB: b.currentAmountMinor,
            pctDiff: pct,
            weekend: a.isWeekend,
          },
          reasonParts: [
            `${a.roomName} is priced ${formatMoney(a.currentAmountMinor, ctx.currency)} on ${a.stayDate} and ${formatMoney(b.currentAmountMinor, ctx.currency)} on ${b.stayDate} — a ${pct}% gap between two comparable ${a.isWeekend ? "weekend" : "weekday"} nights.`,
          ],
        });
      }
    }
  }

  return { opportunities, limited };
}
