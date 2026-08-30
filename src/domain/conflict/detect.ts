import { rangesOverlap } from "@/lib/dates";

export interface OverlapInput {
  id: string;
  sourceEventGroupId: string;
  startDate: string;
  endDate: string;
}

export interface OverlapPair {
  aId: string; // lexicographically smaller id — stable ordering for the Conflict unique key
  bId: string;
  overlapStart: string;
  overlapEnd: string;
}

/**
 * Pure pairwise overlap detection for one room. Two rows conflict when they come
 * from different source events and their date ranges intersect. Rows sharing a
 * sourceEventGroupId (e.g. an Entire-Lodge booking and its per-room rows, or a
 * combined + individual listing for the same stay) are never a conflict.
 */
export function findOverlaps(rows: OverlapInput[]): OverlapPair[] {
  const pairs: OverlapPair[] = [];
  for (let i = 0; i < rows.length; i++) {
    for (let j = i + 1; j < rows.length; j++) {
      const x = rows[i]!;
      const y = rows[j]!;
      if (x.sourceEventGroupId === y.sourceEventGroupId) continue;
      if (!rangesOverlap(x.startDate, x.endDate, y.startDate, y.endDate)) continue;
      const [a, b] = x.id < y.id ? [x, y] : [y, x];
      pairs.push({
        aId: a.id,
        bId: b.id,
        overlapStart: x.startDate > y.startDate ? x.startDate : y.startDate,
        overlapEnd: x.endDate < y.endDate ? x.endDate : y.endDate,
      });
    }
  }
  return pairs;
}
