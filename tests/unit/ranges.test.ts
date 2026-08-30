import { describe, expect, it } from "vitest";
import { coalesceBlockedDays } from "@/domain/canonical/ranges";

describe("coalesceBlockedDays", () => {
  it("merges contiguous days with the same reason + primary", () => {
    const r = coalesceBlockedDays([
      { date: "2026-05-01", reason: "RESERVATION", primaryReservationId: "a" },
      { date: "2026-05-02", reason: "RESERVATION", primaryReservationId: "a" },
      { date: "2026-05-03", reason: "RESERVATION", primaryReservationId: "a" },
    ]);
    expect(r).toEqual([
      { startDate: "2026-05-01", endDate: "2026-05-04", reason: "RESERVATION", primaryReservationId: "a" },
    ]);
  });

  it("breaks on a gap, a reason change, or a primary change", () => {
    const r = coalesceBlockedDays([
      { date: "2026-05-01", reason: "RESERVATION", primaryReservationId: "a" },
      { date: "2026-05-02", reason: "RESERVATION", primaryReservationId: "b" },
      { date: "2026-05-03", reason: "MANUAL", primaryReservationId: "b" },
      { date: "2026-05-10", reason: "MANUAL", primaryReservationId: "b" },
    ]);
    expect(r.map((x) => `${x.startDate}..${x.endDate}:${x.reason}`)).toEqual([
      "2026-05-01..2026-05-02:RESERVATION",
      "2026-05-02..2026-05-03:RESERVATION",
      "2026-05-03..2026-05-04:MANUAL",
      "2026-05-10..2026-05-11:MANUAL",
    ]);
  });

  it("returns [] for no blocked days", () => {
    expect(coalesceBlockedDays([])).toEqual([]);
  });
});
