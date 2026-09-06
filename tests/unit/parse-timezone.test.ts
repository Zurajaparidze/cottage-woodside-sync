import { describe, expect, it } from "vitest";
import { parseIcal } from "@/domain/ical/parse";

/**
 * Characterization tests — they lock in the CURRENT check-in / check-out date
 * behaviour of `parseIcal` for the property timezone (Asia/Tbilisi, a fixed
 * UTC+4 zone with no DST). Nothing here asserts what the behaviour *should* be;
 * it records what it is today so a refactor can't move a date silently.
 *
 * The suite runs under `TZ=UTC` (see the `test` npm script). The only assertion
 * below that depends on the process timezone is the "floating" date-time one,
 * which is called out explicitly.
 */

const TZ = "Asia/Tbilisi";
const cal = (...lines: string[]) =>
  ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//x//EN", ...lines, "END:VCALENDAR"].join("\r\n");
const vevent = (...lines: string[]) => cal("BEGIN:VEVENT", ...lines, "END:VEVENT");
const one = (body: string) => {
  const evs = parseIcal(body, { timezone: TZ, platform: "AIRBNB" });
  expect(evs).toHaveLength(1);
  return evs[0]!;
};

describe("parseIcal — check-in/check-out date boundaries (Asia/Tbilisi)", () => {
  describe("VALUE=DATE (date-only) events", () => {
    it("keeps the written civil dates verbatim and DTEND exclusive", () => {
      const ev = one(
        vevent(
          "UID:d1@x",
          "DTSTART;VALUE=DATE:20260615",
          "DTEND;VALUE=DATE:20260618",
          "SUMMARY:Reserved",
        ),
      );
      expect(ev).toMatchObject({ startDate: "2026-06-15", endDate: "2026-06-18" });
    });

    it("is timezone-independent for date-only values (same result for TZ=UTC and TZ=Pacific/Kiritimati)", () => {
      const body = vevent(
        "UID:d2@x",
        "DTSTART;VALUE=DATE:20260615",
        "DTEND;VALUE=DATE:20260618",
        "SUMMARY:Reserved",
      );
      const a = parseIcal(body, { timezone: "Asia/Tbilisi", platform: "AIRBNB" })[0]!;
      const b = parseIcal(body, { timezone: "Pacific/Kiritimati", platform: "AIRBNB" })[0]!;
      expect(a.startDate).toBe(b.startDate);
      expect(a.endDate).toBe(b.endDate);
      expect(a.startDate).toBe("2026-06-15");
    });

    it("a date-only event with no DTEND becomes a single night (+1 day)", () => {
      const ev = one(vevent("UID:d3@x", "DTSTART;VALUE=DATE:20260615", "SUMMARY:Reserved"));
      expect(ev).toMatchObject({ startDate: "2026-06-15", endDate: "2026-06-16" });
    });

    it("winter and summer date-only events both stay verbatim (Tbilisi has no DST)", () => {
      const summer = one(
        vevent("UID:s@x", "DTSTART;VALUE=DATE:20260701", "DTEND;VALUE=DATE:20260704", "SUMMARY:Reserved"),
      );
      const winter = one(
        vevent("UID:w@x", "DTSTART;VALUE=DATE:20260115", "DTEND;VALUE=DATE:20260118", "SUMMARY:Reserved"),
      );
      expect(summer).toMatchObject({ startDate: "2026-07-01", endDate: "2026-07-04" });
      expect(winter).toMatchObject({ startDate: "2026-01-15", endDate: "2026-01-18" });
    });
  });

  describe("date-time events converted to the property-local civil date", () => {
    it("a TZID=Asia/Tbilisi midday date-time keeps the written dates", () => {
      const ev = one(
        vevent(
          "UID:t1@x",
          "DTSTART;TZID=Asia/Tbilisi:20260615T120000",
          "DTEND;TZID=Asia/Tbilisi:20260618T120000",
          "SUMMARY:Reserved",
        ),
      );
      expect(ev).toMatchObject({ startDate: "2026-06-15", endDate: "2026-06-18" });
    });

    it("a UTC 21:00Z timestamp rolls FORWARD one civil day in Tbilisi (+4 → 01:00 next day)", () => {
      const ev = one(
        vevent(
          "UID:t2@x",
          "DTSTART:20260615T210000Z",
          "DTEND:20260618T210000Z",
          "SUMMARY:Reserved",
        ),
      );
      // 21:00Z on Jun 15 == 01:00 on Jun 16 in Tbilisi -> both ends shift +1 day
      expect(ev).toMatchObject({ startDate: "2026-06-16", endDate: "2026-06-19" });
    });

    it("a UTC 19:00Z timestamp stays on the same civil day in Tbilisi (23:00)", () => {
      const ev = one(
        vevent(
          "UID:t3@x",
          "DTSTART:20260615T190000Z",
          "DTEND:20260618T190000Z",
          "SUMMARY:Reserved",
        ),
      );
      expect(ev).toMatchObject({ startDate: "2026-06-15", endDate: "2026-06-18" });
    });

    it("the +4 shift is identical in winter (no DST): 21:00Z in January also rolls forward", () => {
      const ev = one(
        vevent(
          "UID:t4@x",
          "DTSTART:20260115T210000Z",
          "DTEND:20260118T210000Z",
          "SUMMARY:Reserved",
        ),
      );
      expect(ev).toMatchObject({ startDate: "2026-01-16", endDate: "2026-01-19" });
    });

    it("a DTEND at local midnight resolves to that date; a DTEND at 23:00 local resolves to the day BEFORE", () => {
      const midnight = one(
        vevent(
          "UID:t5@x",
          "DTSTART;TZID=Asia/Tbilisi:20260615T140000",
          "DTEND;TZID=Asia/Tbilisi:20260618T000000",
          "SUMMARY:Reserved",
        ),
      );
      expect(midnight.endDate).toBe("2026-06-18");

      const lateEvening = one(
        vevent(
          "UID:t6@x",
          "DTSTART;TZID=Asia/Tbilisi:20260615T140000",
          "DTEND;TZID=Asia/Tbilisi:20260617T230000",
          "SUMMARY:Reserved",
        ),
      );
      // 23:00 on the 17th is civil date the 17th — one fewer blocked night than a
      // date-only DTEND of 20260618 would produce.
      expect(lateEvening.endDate).toBe("2026-06-17");
    });

    it("guards DTEND <= DTSTART after conversion by falling back to one night", () => {
      const ev = one(
        vevent(
          "UID:t7@x",
          "DTSTART;TZID=Asia/Tbilisi:20260615T120000",
          "DTEND;TZID=Asia/Tbilisi:20260615T090000",
          "SUMMARY:Reserved",
        ),
      );
      expect(ev).toMatchObject({ startDate: "2026-06-15", endDate: "2026-06-16" });
    });

    it("a floating date-time (no Z, no TZID) is read in the process timezone — under TZ=UTC, midday stays on the written date", () => {
      // NOTE: this assertion is process-timezone-dependent by design of node-ical;
      // the test runner pins TZ=UTC, so 12:00 floating -> 12:00 UTC -> 16:00 Tbilisi -> same date.
      const ev = one(
        vevent(
          "UID:t8@x",
          "DTSTART:20260615T120000",
          "DTEND:20260618T120000",
          "SUMMARY:Reserved",
        ),
      );
      expect(ev).toMatchObject({ startDate: "2026-06-15", endDate: "2026-06-18" });
    });
  });
});
