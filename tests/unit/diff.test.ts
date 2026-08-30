import { describe, expect, it } from "vitest";
import { diffReservations, type ExistingRow, type IncomingRow } from "@/domain/reconcile/diff";

const inc = (o: Partial<IncomingRow> & Pick<IncomingRow, "uid" | "roomId" | "startDate" | "endDate">): IncomingRow => ({
  status: "CONFIRMED",
  summary: null,
  description: null,
  icalCreatedAt: null,
  icalLastModifiedAt: null,
  ...o,
});

const ex = (o: Partial<ExistingRow> & Pick<ExistingRow, "id" | "uid" | "roomId" | "startDate" | "endDate">): ExistingRow => ({
  status: "CONFIRMED",
  isEchoSuppressed: false,
  ...o,
});

const base = { previousEventCount: null, distinctIncomingEventCount: 1, truncatedDropPct: 50 };

describe("diffReservations", () => {
  it("classifies a brand-new row", () => {
    const d = diffReservations({
      ...base,
      incoming: [inc({ uid: "u1", roomId: "r1", startDate: "2026-01-01", endDate: "2026-01-03" })],
      existing: [],
    });
    expect(d.toCreate).toHaveLength(1);
    expect(d.toUpdate).toHaveLength(0);
    expect(d.toCancel).toHaveLength(0);
  });

  it("treats a date-range shift on the same UID as an update, not create + cancel", () => {
    const d = diffReservations({
      ...base,
      incoming: [inc({ uid: "u1", roomId: "r1", startDate: "2026-01-02", endDate: "2026-01-05" })],
      existing: [ex({ id: "e1", uid: "u1", roomId: "r1", startDate: "2026-01-01", endDate: "2026-01-03" })],
    });
    expect(d.toCreate).toHaveLength(0);
    expect(d.toUpdate).toEqual([{ id: "e1", row: expect.objectContaining({ startDate: "2026-01-02" }) }]);
    expect(d.toCancel).toHaveLength(0);
  });

  it("marks a vanished row for cancellation", () => {
    const d = diffReservations({
      ...base,
      distinctIncomingEventCount: 0,
      incoming: [],
      existing: [ex({ id: "e1", uid: "u1", roomId: "r1", startDate: "2026-01-01", endDate: "2026-01-03" })],
    });
    expect(d.toCancel.map((r) => r.id)).toEqual(["e1"]);
  });

  it("leaves an identical row unchanged", () => {
    const d = diffReservations({
      ...base,
      incoming: [inc({ uid: "u1", roomId: "r1", startDate: "2026-01-01", endDate: "2026-01-03" })],
      existing: [ex({ id: "e1", uid: "u1", roomId: "r1", startDate: "2026-01-01", endDate: "2026-01-03" })],
    });
    expect(d.unchangedIds).toEqual(["e1"]);
  });

  it("suppresses cancellations when the feed looks truncated", () => {
    const existing = Array.from({ length: 10 }, (_, i) =>
      ex({ id: `e${i}`, uid: `u${i}`, roomId: "r1", startDate: "2026-01-01", endDate: "2026-01-02" }),
    );
    const d = diffReservations({
      incoming: [inc({ uid: "u0", roomId: "r1", startDate: "2026-01-01", endDate: "2026-01-02" })],
      existing,
      previousEventCount: 10,
      distinctIncomingEventCount: 1,
      truncatedDropPct: 50,
    });
    expect(d.truncated).toBe(true);
    expect(d.toCancel).toHaveLength(0);
    expect(d.unchangedIds).toEqual(["e0"]);
  });

  it("does not flag truncation for small feeds", () => {
    const d = diffReservations({
      incoming: [],
      existing: [ex({ id: "e1", uid: "u1", roomId: "r1", startDate: "2026-01-01", endDate: "2026-01-02" })],
      previousEventCount: 2,
      distinctIncomingEventCount: 0,
      truncatedDropPct: 50,
    });
    expect(d.truncated).toBe(false);
    expect(d.toCancel).toHaveLength(1);
  });
});
