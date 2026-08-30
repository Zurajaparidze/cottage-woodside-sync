import { describe, expect, it } from "vitest";
import { findOverlaps, type OverlapInput } from "@/domain/conflict/detect";

const row = (id: string, group: string, startDate: string, endDate: string): OverlapInput => ({
  id,
  sourceEventGroupId: group,
  startDate,
  endDate,
});

describe("findOverlaps", () => {
  it("flags an overlap between two different source events", () => {
    const pairs = findOverlaps([
      row("z-airbnb", "g1", "2026-03-01", "2026-03-05"),
      row("a-booking", "g2", "2026-03-03", "2026-03-08"),
    ]);
    expect(pairs).toEqual([
      { aId: "a-booking", bId: "z-airbnb", overlapStart: "2026-03-03", overlapEnd: "2026-03-05" },
    ]);
  });

  it("ignores rows that share a source-event group (combined + individual listing)", () => {
    expect(
      findOverlaps([
        row("r1", "same", "2026-03-01", "2026-03-05"),
        row("r2", "same", "2026-03-01", "2026-03-05"),
      ]),
    ).toEqual([]);
  });

  it("treats back-to-back stays (checkout == check-in) as no overlap", () => {
    expect(
      findOverlaps([
        row("r1", "g1", "2026-03-01", "2026-03-04"),
        row("r2", "g2", "2026-03-04", "2026-03-07"),
      ]),
    ).toEqual([]);
  });

  it("finds every conflicting pair among three", () => {
    const pairs = findOverlaps([
      row("aa", "g1", "2026-03-01", "2026-03-10"),
      row("bb", "g2", "2026-03-05", "2026-03-06"),
      row("cc", "g3", "2026-03-09", "2026-03-12"),
    ]);
    expect(pairs.map((p) => `${p.aId}/${p.bId}`).sort()).toEqual(["aa/bb", "aa/cc"]);
  });
});
