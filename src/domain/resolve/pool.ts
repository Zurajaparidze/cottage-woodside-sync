/**
 * Flexible-pool allocation for the Airbnb "2-Bedroom Family Suite".
 * The Suite occupies `requiredCount` rooms from a candidate pool; which rooms are
 * decided per reservation. These functions are pure and deterministic so that
 * re-running a sync with unchanged input never reshuffles rooms.
 */

export interface PoolAllocationInput {
  /** Candidate rooms in preference order (Room.sortOrder, then id). */
  candidateRoomIds: string[];
  requiredCount: number;
  /** roomId -> number of overlapping active, non-echo reservations from OTHER groups. */
  contention: ReadonlyMap<string, number>;
}

const c = (m: ReadonlyMap<string, number>, id: string): number => m.get(id) ?? 0;

/** Pick the least-contended rooms; ties broken by the candidate preference order. */
export function allocateLeastContended(input: PoolAllocationInput): string[] {
  const { candidateRoomIds, requiredCount, contention } = input;
  if (requiredCount <= 0) return [];

  const order = new Map(candidateRoomIds.map((id, i) => [id, i]));
  const ranked = [...candidateRoomIds].sort((a, b) => {
    const d = c(contention, a) - c(contention, b);
    return d !== 0 ? d : (order.get(a) ?? 0) - (order.get(b) ?? 0);
  });
  return ranked.slice(0, Math.min(requiredCount, ranked.length));
}

export function totalContention(roomIds: readonly string[], contention: ReadonlyMap<string, number>): number {
  return roomIds.reduce((sum, id) => sum + c(contention, id), 0);
}

function sameSet(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  const sa = [...a].sort();
  const sb = [...b].sort();
  return sa.every((v, i) => v === sb[i]);
}

/**
 * A PROVISIONAL allocation moves only when the candidate pair is STRICTLY less
 * contended than the current one — never on a tie. That guarantees no oscillation
 * and keeps the sync idempotent.
 */
export function shouldReallocate(
  current: readonly string[],
  candidate: readonly string[],
  contention: ReadonlyMap<string, number>,
): boolean {
  if (candidate.length === 0) return false;
  if (sameSet(current, candidate)) return false;
  return totalContention(candidate, contention) < totalContention(current, contention);
}
