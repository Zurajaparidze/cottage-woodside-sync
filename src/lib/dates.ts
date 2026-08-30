import { DateTime } from "luxon";

/** YYYY-MM-DD -> a Date pinned to UTC midnight, for Prisma `@db.Date` columns. */
export const toDbDate = (iso: string): Date => new Date(`${iso}T00:00:00.000Z`);

/** A Prisma `@db.Date` value -> YYYY-MM-DD. */
export const isoFromDb = (d: Date): string =>
  DateTime.fromJSDate(d, { zone: "utc" }).toISODate() ?? "1970-01-01";

export const shiftIso = (iso: string, days: number): string => {
  const out = DateTime.fromISO(iso, { zone: "utc" }).plus({ days }).toISODate();
  if (!out) throw new Error(`shiftIso: invalid date ${iso}`);
  return out;
};

/** Inclusive start, exclusive end. */
export const eachDayIso = (startIso: string, endExclusiveIso: string): string[] => {
  const out: string[] = [];
  let d = DateTime.fromISO(startIso, { zone: "utc" });
  const end = DateTime.fromISO(endExclusiveIso, { zone: "utc" });
  while (d < end) {
    const iso = d.toISODate();
    if (iso) out.push(iso);
    d = d.plus({ days: 1 });
  }
  return out;
};

export const todayIso = (timezone: string): string => {
  const out = DateTime.now().setZone(timezone).toISODate();
  if (!out) throw new Error(`todayIso: invalid timezone ${timezone}`);
  return out;
};

/** Half-open interval overlap: [aStart,aEnd) ∩ [bStart,bEnd) ≠ ∅ */
export const rangesOverlap = (aStart: string, aEnd: string, bStart: string, bEnd: string): boolean =>
  aStart < bEnd && bStart < aEnd;
