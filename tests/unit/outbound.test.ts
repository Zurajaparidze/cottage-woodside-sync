import { describe, expect, it } from "vitest";
import { coalesceDates } from "@/domain/outbound/generate";

describe("coalesceDates", () => {
  it("merges contiguous dates into [start, end) ranges", () => {
    expect(coalesceDates(["2026-06-01", "2026-06-02", "2026-06-03"])).toEqual([
      { start: "2026-06-01", end: "2026-06-04" },
    ]);
  });

  it("breaks on a gap", () => {
    expect(coalesceDates(["2026-06-01", "2026-06-02", "2026-06-05"])).toEqual([
      { start: "2026-06-01", end: "2026-06-03" },
      { start: "2026-06-05", end: "2026-06-06" },
    ]);
  });

  it("sorts and de-duplicates its input", () => {
    expect(coalesceDates(["2026-06-03", "2026-06-01", "2026-06-02", "2026-06-02"])).toEqual([
      { start: "2026-06-01", end: "2026-06-04" },
    ]);
  });

  it("returns [] for no dates", () => {
    expect(coalesceDates([])).toEqual([]);
  });
});
