import { describe, expect, it } from "vitest";
import { redact, redactStr } from "@/lib/log";

describe("redact", () => {
  it("strips URLs from strings", () => {
    expect(redactStr("fetch failed for https://www.airbnb.com/calendar/ical/SECRET.ics now")).toBe(
      "fetch failed for [redacted-url] now",
    );
    expect(redactStr("plain message")).toBe("plain message");
  });

  it("redacts secret-looking object keys and nested URLs", () => {
    const out = redact({
      listingId: "abc",
      icalImportUrl: "https://x/y.ics",
      token: "t",
      nested: { note: "see http://evil/z" },
    }) as Record<string, unknown>;
    expect(out.listingId).toBe("abc");
    expect(out.icalImportUrl).toBe("[redacted]");
    expect(out.token).toBe("[redacted]");
    expect((out.nested as Record<string, unknown>).note).toBe("see [redacted-url]");
  });
});
