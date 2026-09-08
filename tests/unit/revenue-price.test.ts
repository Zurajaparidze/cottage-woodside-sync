import { describe, expect, it } from "vitest";
import { resolveRoomPrice, resolveRoomPlatformPrices, type PriceRow } from "@/domain/revenue/price";

const row = (
  o: Partial<PriceRow> & Pick<PriceRow, "id" | "roomId" | "amountMinor">,
): PriceRow => ({
  platform: "AIRBNB",
  currency: "USD",
  startDate: null,
  endDate: null,
  updatedAt: new Date("2026-01-01T00:00:00Z"),
  note: null,
  ...o,
});

describe("resolveRoomPrice (per platform)", () => {
  it("returns null when no price is on record for that platform", () => {
    expect(resolveRoomPrice([], "r1", "AIRBNB", "2026-06-15")).toBeNull();
  });

  it("returns the base price (with its currency) when there is no dated override", () => {
    const rows = [row({ id: "b", roomId: "r1", amountMinor: 9000 })];
    expect(resolveRoomPrice(rows, "r1", "AIRBNB", "2026-06-15")).toEqual({
      amountMinor: 9000,
      currency: "USD",
      source: "base",
      priceRowId: "b",
    });
  });

  it("a dated override beats the base for its nights only (end exclusive)", () => {
    const rows = [
      row({ id: "b", roomId: "r1", amountMinor: 9000 }),
      row({ id: "o", roomId: "r1", amountMinor: 15000, startDate: "2026-12-28", endDate: "2027-01-02" }),
    ];
    expect(resolveRoomPrice(rows, "r1", "AIRBNB", "2026-12-27")?.amountMinor).toBe(9000);
    expect(resolveRoomPrice(rows, "r1", "AIRBNB", "2026-12-28")).toMatchObject({ amountMinor: 15000, source: "override" });
    expect(resolveRoomPrice(rows, "r1", "AIRBNB", "2027-01-01")?.amountMinor).toBe(15000);
    expect(resolveRoomPrice(rows, "r1", "AIRBNB", "2027-01-02")?.amountMinor).toBe(9000);
  });

  it("overlapping overrides resolve to the most-recently-updated one", () => {
    const rows = [
      row({ id: "b", roomId: "r1", amountMinor: 9000 }),
      row({ id: "old", roomId: "r1", amountMinor: 12000, startDate: "2026-07-01", endDate: "2026-07-10", updatedAt: new Date("2026-05-01T00:00:00Z") }),
      row({ id: "new", roomId: "r1", amountMinor: 13000, startDate: "2026-07-05", endDate: "2026-07-08", updatedAt: new Date("2026-06-01T00:00:00Z") }),
    ];
    expect(resolveRoomPrice(rows, "r1", "AIRBNB", "2026-07-06")).toMatchObject({ amountMinor: 13000, priceRowId: "new" });
    expect(resolveRoomPrice(rows, "r1", "AIRBNB", "2026-07-03")?.amountMinor).toBe(12000);
  });

  it("is scoped per room", () => {
    const rows = [row({ id: "b1", roomId: "r1", amountMinor: 9000 }), row({ id: "b2", roomId: "r2", amountMinor: 11000 })];
    expect(resolveRoomPrice(rows, "r2", "AIRBNB", "2026-06-15")?.amountMinor).toBe(11000);
    expect(resolveRoomPrice(rows, "r3", "AIRBNB", "2026-06-15")).toBeNull();
  });

  it("Airbnb and Booking.com prices are stored and read completely independently, each in its own currency", () => {
    const rows = [
      row({ id: "a", roomId: "r1", platform: "AIRBNB", currency: "USD", amountMinor: 9000 }),
      row({ id: "b", roomId: "r1", platform: "BOOKING", currency: "GEL", amountMinor: 24000 }),
    ];
    expect(resolveRoomPrice(rows, "r1", "AIRBNB", "2026-06-15")).toMatchObject({ amountMinor: 9000, currency: "USD" });
    expect(resolveRoomPrice(rows, "r1", "AIRBNB", "2026-06-15")?.amountMinor).not.toBe(24000);
    expect(resolveRoomPrice(rows, "r1", "BOOKING", "2026-06-15")).toMatchObject({ amountMinor: 24000, currency: "GEL" });
  });

  it("a price set on only one platform leaves the other reading 'not set'", () => {
    const rows = [row({ id: "a", roomId: "r1", platform: "AIRBNB", currency: "USD", amountMinor: 9000 })];
    expect(resolveRoomPrice(rows, "r1", "AIRBNB", "2026-06-15")?.amountMinor).toBe(9000);
    expect(resolveRoomPrice(rows, "r1", "BOOKING", "2026-06-15")).toBeNull();
  });

  it("a Booking.com override never affects the Airbnb price and vice versa", () => {
    const rows = [
      row({ id: "a", roomId: "r1", platform: "AIRBNB", currency: "USD", amountMinor: 9000 }),
      row({ id: "b", roomId: "r1", platform: "BOOKING", currency: "GEL", amountMinor: 24000 }),
      row({ id: "bo", roomId: "r1", platform: "BOOKING", currency: "GEL", amountMinor: 30000, startDate: "2026-07-01", endDate: "2026-07-05" }),
    ];
    expect(resolveRoomPrice(rows, "r1", "AIRBNB", "2026-07-02")?.amountMinor).toBe(9000); // unmoved
    expect(resolveRoomPrice(rows, "r1", "BOOKING", "2026-07-02")?.amountMinor).toBe(30000); // Booking override applies
  });
});

describe("resolveRoomPlatformPrices", () => {
  it("returns an entry per platform, each independent", () => {
    const rows = [
      row({ id: "a", roomId: "r1", platform: "AIRBNB", currency: "USD", amountMinor: 9000 }),
      row({ id: "b", roomId: "r1", platform: "BOOKING", currency: "GEL", amountMinor: 24000 }),
    ];
    const got = resolveRoomPlatformPrices(rows, "r1", "2026-06-15");
    expect(got.AIRBNB).toMatchObject({ amountMinor: 9000, currency: "USD" });
    expect(got.BOOKING).toMatchObject({ amountMinor: 24000, currency: "GEL" });
  });

  it("null for a platform with no price", () => {
    const rows = [row({ id: "a", roomId: "r1", platform: "AIRBNB", currency: "USD", amountMinor: 9000 })];
    const got = resolveRoomPlatformPrices(rows, "r1", "2026-06-15");
    expect(got.AIRBNB).not.toBeNull();
    expect(got.BOOKING).toBeNull();
  });
});
