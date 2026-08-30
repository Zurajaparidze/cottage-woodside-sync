import { describe, expect, it } from "vitest";
import { allocateLeastContended, shouldReallocate, totalContention } from "@/domain/resolve/pool";

const pool = ["room-1", "room-2", "room-3", "room-4"];

describe("allocateLeastContended", () => {
  it("picks the two least-contended rooms", () => {
    const contention = new Map([
      ["room-1", 2],
      ["room-2", 0],
      ["room-3", 1],
      ["room-4", 0],
    ]);
    expect(allocateLeastContended({ candidateRoomIds: pool, requiredCount: 2, contention })).toEqual([
      "room-2",
      "room-4",
    ]);
  });

  it("breaks ties by preference order (sortOrder) and is deterministic", () => {
    const contention = new Map<string, number>(); // all zero
    const a = allocateLeastContended({ candidateRoomIds: pool, requiredCount: 2, contention });
    const b = allocateLeastContended({ candidateRoomIds: pool, requiredCount: 2, contention });
    expect(a).toEqual(["room-1", "room-2"]);
    expect(a).toEqual(b);
  });

  it("clamps to the pool size and handles zero", () => {
    expect(allocateLeastContended({ candidateRoomIds: pool, requiredCount: 9, contention: new Map() })).toHaveLength(4);
    expect(allocateLeastContended({ candidateRoomIds: pool, requiredCount: 0, contention: new Map() })).toEqual([]);
  });
});

describe("shouldReallocate", () => {
  const contention = new Map([
    ["room-1", 3],
    ["room-2", 0],
    ["room-3", 0],
    ["room-4", 1],
  ]);

  it("moves only when strictly less contended", () => {
    expect(shouldReallocate(["room-1", "room-4"], ["room-2", "room-3"], contention)).toBe(true);
  });

  it("does not move on an equal-contention alternative (no oscillation)", () => {
    const flat = new Map([
      ["room-1", 1],
      ["room-2", 1],
      ["room-3", 1],
      ["room-4", 1],
    ]);
    expect(shouldReallocate(["room-1", "room-2"], ["room-3", "room-4"], flat)).toBe(false);
  });

  it("does not move when the set is unchanged", () => {
    expect(shouldReallocate(["room-2", "room-3"], ["room-3", "room-2"], contention)).toBe(false);
  });

  it("totalContention sums per-room counts", () => {
    expect(totalContention(["room-1", "room-4"], contention)).toBe(4);
  });
});
