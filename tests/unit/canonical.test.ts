import { describe, expect, it } from "vitest";
import { computeRoomCanonical, type CanonConfig, type CanonReservation } from "@/domain/canonical/compute";

const cfg = (o: Partial<CanonConfig> = {}): CanonConfig => ({
  bufferDaysBefore: 0,
  bufferDaysAfter: 0,
  unknownStatusBlocks: true,
  conflictWidensBlocks: true,
  ...o,
});
const win = { startDate: "2026-01-01", endDate: "2026-02-01" };
const res = (o: Partial<CanonReservation> & Pick<CanonReservation, "id" | "startDate" | "endDate">): CanonReservation => ({
  source: "BOOKING",
  status: "CONFIRMED",
  ...o,
});

describe("computeRoomCanonical", () => {
  it("blocks each night of a reservation, excluding the checkout day", () => {
    const days = computeRoomCanonical([res({ id: "a", startDate: "2026-01-10", endDate: "2026-01-13" })], [], cfg(), win);
    expect(days.map((d) => d.date)).toEqual(["2026-01-10", "2026-01-11", "2026-01-12"]);
    expect(days.every((d) => d.reason === "RESERVATION" && d.primaryReservationId === "a")).toBe(true);
  });

  it("clamps to the window", () => {
    const days = computeRoomCanonical([res({ id: "a", startDate: "2025-12-28", endDate: "2026-01-03" })], [], cfg(), win);
    expect(days.map((d) => d.date)).toEqual(["2026-01-01", "2026-01-02"]);
  });

  it("picks the highest-priority reason on overlapping days and counts contributors", () => {
    const days = computeRoomCanonical(
      [
        res({ id: "imp", status: "BLOCKED", startDate: "2026-01-10", endDate: "2026-01-14" }),
        res({ id: "man", source: "MANUAL", status: "BLOCKED", startDate: "2026-01-11", endDate: "2026-01-13" }),
        res({ id: "gb", source: "AIRBNB", status: "CONFIRMED", startDate: "2026-01-12", endDate: "2026-01-13" }),
      ],
      [],
      cfg(),
      win,
    );
    const byDate = Object.fromEntries(days.map((d) => [d.date, d]));
    expect(byDate["2026-01-10"]).toMatchObject({ reason: "IMPORTED_BLOCK", contributingCount: 1 });
    expect(byDate["2026-01-11"]).toMatchObject({ reason: "MANUAL", contributingCount: 2 });
    expect(byDate["2026-01-12"]).toMatchObject({ reason: "RESERVATION", primaryReservationId: "gb", contributingCount: 3 });
    expect(byDate["2026-01-13"]).toMatchObject({ reason: "IMPORTED_BLOCK", contributingCount: 1 }); // only "imp" still covers
    expect(byDate["2026-01-14"]).toBeUndefined(); // checkout day of "imp"
  });

  it("drops UNKNOWN events when unknownStatusBlocks is false", () => {
    const rs = [res({ id: "u", status: "UNKNOWN", startDate: "2026-01-05", endDate: "2026-01-08" })];
    expect(computeRoomCanonical(rs, [], cfg({ unknownStatusBlocks: false }), win)).toEqual([]);
    expect(computeRoomCanonical(rs, [], cfg({ unknownStatusBlocks: true }), win)).toHaveLength(3);
  });

  it("widens a confirmed guest booking by buffer days (not manual blocks)", () => {
    const days = computeRoomCanonical(
      [res({ id: "gb", source: "AIRBNB", status: "CONFIRMED", startDate: "2026-01-10", endDate: "2026-01-12" })],
      [],
      cfg({ bufferDaysBefore: 1, bufferDaysAfter: 2 }),
      win,
    );
    expect(days.map((d) => d.date)).toEqual(["2026-01-09", "2026-01-10", "2026-01-11", "2026-01-12", "2026-01-13"]);
  });

  it("forces the disputed window blocked when conflictWidensBlocks is on", () => {
    const days = computeRoomCanonical([], [{ startDate: "2026-01-20", endDate: "2026-01-23" }], cfg(), win);
    expect(days.map((d) => d.date)).toEqual(["2026-01-20", "2026-01-21", "2026-01-22"]);
    expect(days.every((d) => d.reason === "IMPORTED_BLOCK" && d.primaryReservationId === null)).toBe(true);
  });
});
