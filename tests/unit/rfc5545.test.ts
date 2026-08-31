import { describe, expect, it } from "vitest";
import icalGenerator from "ical-generator";
import { assertRfc5545 } from "../support/rfc5545";
import { parseIcal } from "@/domain/ical/parse";
import { coalesceDates } from "@/domain/outbound/generate";

/** Mirror of generateListingIcs's calendar construction, without a DB. */
function buildIcs(ranges: { start: string; end: string }[]): string {
  const cal = icalGenerator({ name: "Blocked dates", prodId: { company: "woodside-sync", product: "feed", language: "EN" } });
  for (const r of ranges) {
    cal.createEvent({
      id: `woodside-cktest0000000000000000000-${r.start}-${r.end}@sync`,
      start: new Date(`${r.start}T00:00:00.000Z`),
      end: new Date(`${r.end}T00:00:00.000Z`),
      allDay: true,
      summary: "Not available",
      stamp: new Date(0),
    });
  }
  return cal.toString();
}

describe("generated .ics is valid RFC 5545", () => {
  const cases: Record<string, { start: string; end: string }[]> = {
    empty: [],
    "single range": [{ start: "2026-09-20", end: "2026-09-23" }],
    "many disjoint ranges": coalesceDates([
      "2026-01-01",
      "2026-01-02",
      "2026-03-10",
      "2026-06-15",
      "2026-06-16",
      "2026-06-17",
      "2026-12-31",
    ]),
    "long single block": [{ start: "2026-01-01", end: "2027-01-01" }],
  };

  for (const [name, ranges] of Object.entries(cases)) {
    it(name, () => {
      const body = buildIcs(ranges);
      expect(() => assertRfc5545(body)).not.toThrow();
      // and it round-trips through our own parser to the same ranges
      const parsed = parseIcal(body, { timezone: "Asia/Tbilisi", platform: "AIRBNB" });
      expect(parsed.map((e) => ({ start: e.startDate, end: e.endDate }))).toEqual(ranges);
      expect(parsed.every((e) => e.status === "BLOCKED" && e.summary === "Not available")).toBe(true);
    });
  }

  it("the validator rejects bad output", () => {
    expect(() => assertRfc5545("BEGIN:VCALENDAR\nVERSION:2.0\nEND:VCALENDAR")).toThrow(/bare LF/);
    expect(() => assertRfc5545("nope")).toThrow(/BEGIN:VCALENDAR/);
  });
});
