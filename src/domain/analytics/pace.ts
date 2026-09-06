import type { PrismaClient, SnapshotState } from "@prisma/client";
import { isoFromDb, toDbDate } from "@/lib/dates";
import { MIN_HISTORY_DAYS_FOR_PACE, PACE_WINDOWS_DAYS, paceHistoryNeeds } from "./config";
import type { BookingPaceAnalytics, PaceWindow } from "./types";

type StateMap = Map<string, SnapshotState>; // key: `${roomId}|${stayDate}`

async function loadCapture(prisma: PrismaClient, captureDate: Date): Promise<StateMap> {
  const rows = await prisma.availabilitySnapshot.findMany({
    where: { captureDate },
    select: { roomId: true, stayDate: true, state: true },
  });
  const m: StateMap = new Map();
  for (const r of rows) m.set(`${r.roomId}|${isoFromDb(r.stayDate)}`, r.state);
  return m;
}

/**
 * Net booked room-nights that flipped between two captures, counting only nights
 * that are still in the future as of the later capture and that appear in BOTH
 * captures (so the rolling window's newly-entered tail doesn't inflate anything).
 */
function diffNet(earlier: StateMap, later: StateMap, laterCaptureIso: string) {
  let flippedToBooked = 0;
  let flippedToAvailable = 0;
  for (const [key, laterState] of later) {
    const stayDate = key.slice(key.indexOf("|") + 1);
    if (stayDate < laterCaptureIso) continue;
    const earlierState = earlier.get(key);
    if (earlierState === undefined) continue; // not tracked in the earlier capture — skip
    const wasOccupied = earlierState === "OCCUPIED";
    const isOccupied = laterState === "OCCUPIED";
    if (!wasOccupied && isOccupied) flippedToBooked += 1;
    else if (wasOccupied && !isOccupied) flippedToAvailable += 1;
  }
  return { flippedToBooked, flippedToAvailable, net: flippedToBooked - flippedToAvailable };
}

/** Newest successful capture whose date is on or before `onOrBefore` (ISO). */
function pickCapture(dates: string[], onOrBefore: string): string | null {
  let best: string | null = null;
  for (const d of dates) if (d <= onOrBefore && (best === null || d > best)) best = d;
  return best;
}

/**
 * Booking pace: net new booked room-nights over the trailing 7 / 14 / 30 days,
 * each compared to its immediately-prior equal-length period. No seasonal
 * baseline — there isn't enough history for one. When a window can't be backed
 * by the required snapshots it reports `insufficient_history` explicitly rather
 * than a fabricated number.
 *
 * PRICING (later phase): pace is in room-nights; a revenue-weighted pace needs rates.
 */
export async function computeBookingPace(prisma: PrismaClient): Promise<BookingPaceAnalytics> {
  const runs = await prisma.snapshotRun.findMany({
    where: { status: "SUCCESS" },
    orderBy: { captureDate: "desc" },
    select: { captureDate: true },
  });
  const captureIsos = runs.map((r) => isoFromDb(r.captureDate));
  const historyDays = captureIsos.length;
  const latestCaptureDate = captureIsos[0] ?? null;
  const oldestCaptureDate = captureIsos[historyDays - 1] ?? null;

  if (historyDays < MIN_HISTORY_DAYS_FOR_PACE || latestCaptureDate === null) {
    return {
      insufficientHistory: true,
      historyDays,
      oldestCaptureDate,
      latestCaptureDate,
      windows: PACE_WINDOWS_DAYS.map((windowDays) => ({
        windowDays,
        status: "insufficient_history" as const,
        needDays: paceHistoryNeeds(windowDays).trailing,
        haveDays: 0,
      })),
    };
  }

  const latestMap = await loadCapture(prisma, toDbDate(latestCaptureDate));
  const oldestGapDays = Math.round(
    (Date.parse(`${latestCaptureDate}T00:00:00Z`) - Date.parse(`${oldestCaptureDate}T00:00:00Z`)) / 86_400_000,
  );

  const shift = (iso: string, days: number) =>
    new Date(Date.parse(`${iso}T00:00:00Z`) - days * 86_400_000).toISOString().slice(0, 10);

  const windows: PaceWindow[] = [];
  for (const windowDays of PACE_WINDOWS_DAYS) {
    const need = paceHistoryNeeds(windowDays);
    const trailingStartIso = pickCapture(captureIsos, shift(latestCaptureDate, windowDays));

    if (!trailingStartIso || trailingStartIso === latestCaptureDate) {
      windows.push({
        windowDays,
        status: "insufficient_history",
        needDays: need.trailing,
        haveDays: oldestGapDays,
      });
      continue;
    }

    const trailingStartMap = await loadCapture(prisma, toDbDate(trailingStartIso));
    const trailing = diffNet(trailingStartMap, latestMap, latestCaptureDate);

    // prior equal-length period: [t - 2W, t - W]
    const priorStartIso = pickCapture(captureIsos, shift(latestCaptureDate, windowDays * 2));
    let prior: PaceWindow["prior"] = null;
    let deltaVsPrior: number | null = null;
    if (priorStartIso && priorStartIso !== trailingStartIso) {
      const priorStartMap = await loadCapture(prisma, toDbDate(priorStartIso));
      const priorDiff = diffNet(priorStartMap, trailingStartMap, trailingStartIso);
      prior = { fromCaptureDate: priorStartIso, toCaptureDate: trailingStartIso, net: priorDiff.net };
      deltaVsPrior = trailing.net - priorDiff.net;
    }

    windows.push({
      windowDays,
      status: "ok",
      trailing: {
        fromCaptureDate: trailingStartIso,
        toCaptureDate: latestCaptureDate,
        flippedToBooked: trailing.flippedToBooked,
        flippedToAvailable: trailing.flippedToAvailable,
        net: trailing.net,
      },
      prior,
      deltaVsPrior,
    });
  }

  return {
    insufficientHistory: false,
    historyDays,
    oldestCaptureDate,
    latestCaptureDate,
    windows,
  };
}
