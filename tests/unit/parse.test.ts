import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { parseIcal } from "@/domain/ical/parse";
import { IcalParseError } from "@/domain/ical/types";

const fx = (name: string): string =>
  readFileSync(fileURLToPath(new URL(`../fixtures/${name}`, import.meta.url)), "utf8");

describe("parseIcal", () => {
  it("parses an Airbnb individual feed: reservation + block", () => {
    const events = parseIcal(fx("airbnb-individual.ics"), { timezone: "Asia/Tbilisi", platform: "AIRBNB" });
    expect(events).toHaveLength(2);

    const res = events.find((e) => e.uid === "1a2b3c-airbnb-res-0001@airbnb.com")!;
    expect(res.startDate).toBe("2026-01-15");
    expect(res.endDate).toBe("2026-01-18"); // DTEND stays exclusive
    expect(res.status).toBe("CONFIRMED");
    expect(res.looksLikeReservation).toBe(true);
    expect(res.icalCreatedAt).toBeInstanceOf(Date);

    const blk = events.find((e) => e.uid === "1a2b3c-airbnb-blk-0002@airbnb.com")!;
    expect(blk.status).toBe("BLOCKED");
    expect(blk.looksLikeReservation).toBe(false);
  });

  it("parses a Booking.com feed — every non-cancelled event is occupancy", () => {
    const events = parseIcal(fx("booking-room.ics"), { timezone: "Asia/Tbilisi", platform: "BOOKING" });
    // Booking.com's feed can't distinguish a booking from a hold, so both count.
    expect(events.map((e) => e.status).sort()).toEqual(["CONFIRMED", "CONFIRMED"]);
  });

  it("maps STATUS:CANCELLED", () => {
    const [ev] = parseIcal(fx("cancelled.ics"), { timezone: "Asia/Tbilisi", platform: "AIRBNB" });
    expect(ev?.status).toBe("CANCELLED");
  });

  it("handles missing DTEND, zero-length, and back-to-back events", () => {
    const events = parseIcal(fx("all-day-and-dtend-edge.ics"), { timezone: "Asia/Tbilisi", platform: "AIRBNB" });
    const byUid = Object.fromEntries(events.map((e) => [e.uid, e]));

    expect(byUid["edge-no-dtend@example.com"]).toMatchObject({ startDate: "2026-04-01", endDate: "2026-04-02" });
    expect(byUid["edge-zero-length@example.com"]).toMatchObject({ startDate: "2026-04-10", endDate: "2026-04-11" });
    // checkout day of A equals check-in day of B — both preserved, no overlap
    expect(byUid["edge-backtoback-a@example.com"]?.endDate).toBe("2026-04-23");
    expect(byUid["edge-backtoback-b@example.com"]?.startDate).toBe("2026-04-23");
  });

  it("returns [] for a well-formed empty calendar", () => {
    expect(parseIcal(fx("empty.ics"), { timezone: "Asia/Tbilisi", platform: "AIRBNB" })).toEqual([]);
  });

  it("throws IcalParseError for a non-iCalendar body", () => {
    expect(() => parseIcal(fx("malformed.ics"), { timezone: "Asia/Tbilisi", platform: "AIRBNB" })).toThrow(
      IcalParseError,
    );
  });

  it("skips events without a UID", () => {
    const body = [
      "BEGIN:VCALENDAR",
      "VERSION:2.0",
      "PRODID:x",
      "BEGIN:VEVENT",
      "DTSTART;VALUE=DATE:20260101",
      "DTEND;VALUE=DATE:20260102",
      "SUMMARY:Reserved",
      "END:VEVENT",
      "END:VCALENDAR",
    ].join("\n");
    expect(parseIcal(body, { timezone: "Asia/Tbilisi", platform: "AIRBNB" })).toEqual([]);
  });
});
