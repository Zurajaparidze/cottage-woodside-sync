import { describe, expect, it } from "vitest";
import { resolveRoomPrice, type PriceRow } from "@/domain/revenue/price";

const row = (o: Partial<PriceRow> & Pick<PriceRow, "id" | "roomId" | "amountMinor">): PriceRow => ({
  startDate: null,
  endDate: null,
  updatedAt: new Date("2026-01-01T00:00:00Z"),
  note: null,
  ...o,
});

describe("resolveRoomPrice", () => {
  it("returns null when no price is on record", () => {
    expect(resolveRoomPrice([], "r1", "2026-06-15")).toBeNull();
  });

  it("returns the base price when there is no dated override", () => {
    const rows = [row({ id: "b", roomId: "r1", amountMinor: 9000 })];
    expect(resolveRoomPrice(rows, "r1", "2026-06-15")).toEqual({ amountMinor: 9000, source: "base", priceRowId: "b" });
  });

  it("a dated override beats the base for its nights only (end exclusive)", () => {
    const rows = [
      row({ id: "b", roomId: "r1", amountMinor: 9000 }),
      row({ id: "o", roomId: "r1", amountMinor: 15000, startDate: "2026-12-28", endDate: "2027-01-02" }),
    ];
    expect(resolveRoomPrice(rows, "r1", "2026-12-27")?.amountMinor).toBe(9000); // before
    expect(resolveRoomPrice(rows, "r1", "2026-12-28")).toMatchObject({ amountMinor: 15000, source: "override" });
    expect(resolveRoomPrice(rows, "r1", "2027-01-01")?.amountMinor).toBe(15000);
    expect(resolveRoomPrice(rows, "r1", "2027-01-02")?.amountMinor).toBe(9000); // end is exclusive
  });

  it("overlapping overrides resolve to the most-recently-updated one", () => {
    const rows = [
      row({ id: "b", roomId: "r1", amountMinor: 9000 }),
      row({ id: "old", roomId: "r1", amountMinor: 12000, startDate: "2026-07-01", endDate: "2026-07-10", updatedAt: new Date("2026-05-01T00:00:00Z") }),
      row({ id: "new", roomId: "r1", amountMinor: 13000, startDate: "2026-07-05", endDate: "2026-07-08", updatedAt: new Date("2026-06-01T00:00:00Z") }),
    ];
    expect(resolveRoomPrice(rows, "r1", "2026-07-06")).toMatchObject({ amountMinor: 13000, priceRowId: "new" });
    expect(resolveRoomPrice(rows, "r1", "2026-07-03")?.amountMinor).toBe(12000); // only "old" covers it
  });

  it("is scoped per room", () => {
    const rows = [row({ id: "b1", roomId: "r1", amountMinor: 9000 }), row({ id: "b2", roomId: "r2", amountMinor: 11000 })];
    expect(resolveRoomPrice(rows, "r2", "2026-06-15")?.amountMinor).toBe(11000);
    expect(resolveRoomPrice(rows, "r3", "2026-06-15")).toBeNull();
  });
});
