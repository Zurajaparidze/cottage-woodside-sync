import { describe, expect, it } from "vitest";
import { addressIsPrivate, assertSafeUrl, SsrfBlockedError } from "@/lib/net/ssrf";

const resolvesTo =
  (...addrs: string[]) =>
  async () =>
    addrs;

describe("addressIsPrivate", () => {
  it.each([
    ["127.0.0.1", true],
    ["10.1.2.3", true],
    ["172.16.0.1", true],
    ["172.31.255.255", true],
    ["192.168.1.1", true],
    ["169.254.169.254", true], // cloud metadata
    ["100.64.0.1", true], // CGNAT
    ["0.0.0.0", true],
    ["::1", true],
    ["fd00::1", true],
    ["fe80::1", true],
    ["::ffff:10.0.0.1", true],
    ["8.8.8.8", false],
    ["1.1.1.1", false],
    ["93.184.216.34", false],
  ])("%s -> private=%s", (ip, expected) => {
    expect(addressIsPrivate(ip)).toBe(expected);
  });
});

describe("assertSafeUrl", () => {
  it("rejects non-http(s) schemes", async () => {
    await expect(assertSafeUrl("file:///etc/passwd", { allowlist: false })).rejects.toThrow(SsrfBlockedError);
    await expect(assertSafeUrl("ftp://example.com/x", { allowlist: false })).rejects.toThrow(SsrfBlockedError);
  });

  it("rejects hosts that resolve to private/loopback/link-local addresses", async () => {
    await expect(
      assertSafeUrl("https://sneaky.example.com/cal.ics", { allowlist: false, resolver: resolvesTo("10.0.0.5") }),
    ).rejects.toThrow(/non-public/);
    await expect(
      assertSafeUrl("http://localhost:3000/cal.ics", { allowlist: false, resolver: resolvesTo("127.0.0.1") }),
    ).rejects.toThrow(SsrfBlockedError);
    await expect(
      assertSafeUrl("http://169.254.169.254/latest/meta-data/", { allowlist: false }),
    ).rejects.toThrow(SsrfBlockedError);
  });

  it("rejects a literal private IP host", async () => {
    await expect(assertSafeUrl("http://192.168.0.10/cal.ics", { allowlist: false })).rejects.toThrow(SsrfBlockedError);
  });

  it("accepts a public host", async () => {
    const safe = await assertSafeUrl("https://feed.example.com/cal.ics", {
      allowlist: false,
      resolver: resolvesTo("93.184.216.34"),
    });
    expect(safe.url.hostname).toBe("feed.example.com");
    expect(safe.addresses).toEqual(["93.184.216.34"]);
  });

  it("enforces the host allowlist by default", async () => {
    await expect(
      assertSafeUrl("https://evil.example.com/cal.ics", { resolver: resolvesTo("93.184.216.34") }),
    ).rejects.toThrow(/not allowed/);
    await expect(
      assertSafeUrl("https://www.airbnb.com/calendar/ical/123.ics", { resolver: resolvesTo("93.184.216.34") }),
    ).resolves.toBeDefined();
    await expect(
      assertSafeUrl("https://admin.booking.com/hotel/ical.html?t=abc", { resolver: resolvesTo("93.184.216.34") }),
    ).resolves.toBeDefined();
  });
});
