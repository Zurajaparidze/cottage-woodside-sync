import { describe, expect, it } from "vitest";
import { parseIcal } from "@/domain/ical/parse";
import { IcalParseError } from "@/domain/ical/types";

const TZ = "Asia/Tbilisi";
const cal = (...lines: string[]) => ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//x//EN", ...lines, "END:VCALENDAR"].join("\r\n");
const vevent = (...lines: string[]) => cal("BEGIN:VEVENT", ...lines, "END:VEVENT");
const one = (body: string) => {
  const evs = parseIcal(body, { timezone: TZ, platform: "AIRBNB" });
  return evs[0]!;
};

describe("parseIcal — real-world quirks", () => {
  it("accepts a UTF-8 BOM before BEGIN:VCALENDAR", () => {
    const body = "﻿" + vevent("UID:bom@x", "DTSTART;VALUE=DATE:20260101", "DTEND;VALUE=DATE:20260102", "SUMMARY:Reserved");
    expect(one(body)).toMatchObject({ uid: "bom@x", startDate: "2026-01-01", endDate: "2026-01-02", status: "CONFIRMED" });
  });

  it("treats a bare 8-digit DTSTART (no VALUE=DATE) as an all-day date", () => {
    const ev = one(vevent("UID:bare@x", "DTSTART:20260101", "DTEND:20260103", "SUMMARY:Reserved"));
    expect(ev).toMatchObject({ startDate: "2026-01-01", endDate: "2026-01-03" });
  });

  it("unescapes \\, \\; and \\n in SUMMARY / DESCRIPTION and still derives status", () => {
    const ev = one(
      vevent(
        "UID:esc@x",
        "DTSTART;VALUE=DATE:20260101",
        "DTEND;VALUE=DATE:20260102",
        "SUMMARY:Reserved\\, guest\\; VIP",
        "DESCRIPTION:Booked via app\\nReservation URL: https://www.airbnb.com/hosting/reservations/HM1",
      ),
    );
    expect(ev.summary).toBe("Reserved, guest; VIP");
    expect(ev.description).toContain("\n");
    expect(ev.status).toBe("CONFIRMED");
    expect(ev.looksLikeReservation).toBe(true);
  });

  it("unfolds a DESCRIPTION split across physical lines", () => {
    const body = cal(
      "BEGIN:VEVENT",
      "UID:fold@x",
      "DTSTART;VALUE=DATE:20260101",
      "DTEND;VALUE=DATE:20260102",
      "DESCRIPTION:This description was folded across two physical lines per RFC 55",
      " 45 continuation rules",
      "SUMMARY:Airbnb (Not available)",
      "END:VEVENT",
    );
    const ev = one(body);
    expect(ev.description).toBe("This description was folded across two physical lines per RFC 5545 continuation rules");
    expect(ev.status).toBe("BLOCKED");
  });

  it("converts a TZID date-time to the property-local civil date (may cross a day)", () => {
    // 23:00 on Jun 15 in Los Angeles == 10:00 on Jun 16 in Tbilisi
    const body = cal(
      "BEGIN:VTIMEZONE",
      "TZID:America/Los_Angeles",
      "BEGIN:DAYLIGHT",
      "DTSTART:20200308T020000",
      "TZOFFSETFROM:-0800",
      "TZOFFSETTO:-0700",
      "END:DAYLIGHT",
      "END:VTIMEZONE",
      "BEGIN:VEVENT",
      "UID:tz@x",
      "DTSTART;TZID=America/Los_Angeles:20260615T230000",
      "DTEND;TZID=America/Los_Angeles:20260618T100000",
      "SUMMARY:Reserved",
      "END:VEVENT",
    );
    expect(one(body)).toMatchObject({ startDate: "2026-06-16", endDate: "2026-06-18" });
  });

  it("ignores X- props, SEQUENCE, TRANSP, CLASS, METHOD", () => {
    const body = cal(
      "METHOD:PUBLISH",
      "BEGIN:VEVENT",
      "UID:extra@x",
      "SEQUENCE:3",
      "TRANSP:OPAQUE",
      "CLASS:PRIVATE",
      "X-APPLE-TRAVEL-ADVISORY-BEHAVIOR:AUTOMATIC",
      "DTSTART;VALUE=DATE:20260201",
      "DTEND;VALUE=DATE:20260204",
      "SUMMARY:CLOSED - Not available",
      "END:VEVENT",
    );
    expect(one(body)).toMatchObject({ uid: "extra@x", status: "BLOCKED", startDate: "2026-02-01" });
  });

  it("skips VEVENTs with no UID but keeps the rest", () => {
    const body = cal(
      "BEGIN:VEVENT",
      "DTSTART;VALUE=DATE:20260101",
      "DTEND;VALUE=DATE:20260102",
      "SUMMARY:Reserved",
      "END:VEVENT",
      "BEGIN:VEVENT",
      "UID:keep@x",
      "DTSTART;VALUE=DATE:20260201",
      "DTEND;VALUE=DATE:20260202",
      "SUMMARY:Reserved",
      "END:VEVENT",
    );
    const evs = parseIcal(body, { timezone: TZ, platform: "AIRBNB" });
    expect(evs.map((e) => e.uid)).toEqual(["keep@x"]);
  });

  it("guards DTEND <= DTSTART by falling back to a one-night block", () => {
    const ev = one(vevent("UID:rev@x", "DTSTART;VALUE=DATE:20260110", "DTEND;VALUE=DATE:20260105", "SUMMARY:Not available"));
    expect(ev).toMatchObject({ startDate: "2026-01-10", endDate: "2026-01-11" });
  });

  it("parses a plausible full Booking.com feed", () => {
    const body = [
      "BEGIN:VCALENDAR",
      "PRODID:-//Booking.com//Hotel Availability Calendar//EN",
      "VERSION:2.0",
      "CALSCALE:GREGORIAN",
      "BEGIN:VEVENT",
      "DTEND;VALUE=DATE:20260315",
      "DTSTART;VALUE=DATE:20260312",
      "UID:9f8e7d6c5b4a@booking.com",
      "SUMMARY:CLOSED - Not available",
      "DESCRIPTION:CLOSED - Not available",
      "END:VEVENT",
      "BEGIN:VEVENT",
      "DTEND;VALUE=DATE:20260401",
      "DTSTART;VALUE=DATE:20260329",
      "UID:1a2b3c4d5e6f@booking.com",
      "SUMMARY:Reserved",
      "END:VEVENT",
      "END:VCALENDAR",
    ].join("\r\n");
    const evs = parseIcal(body, { timezone: TZ, platform: "BOOKING" });
    expect(evs).toHaveLength(2);
    // Booking.com's feed is availability-only; both events are real occupancy.
    expect(evs.map((e) => e.status).sort()).toEqual(["CONFIRMED", "CONFIRMED"]);
    // "block-shaped" for echo-suppression purposes is a separate signal:
    expect(evs.find((e) => e.uid === "9f8e7d6c5b4a@booking.com")!.looksLikeReservation).toBe(false);
  });

  it("throws on an HTML error page served as a feed", () => {
    expect(() => parseIcal("<!DOCTYPE html><html><body>403 Forbidden</body></html>", { timezone: TZ, platform: "AIRBNB" })).toThrow(
      IcalParseError,
    );
  });
});
