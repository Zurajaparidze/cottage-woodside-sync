import { describe, expect, it, vi } from "vitest";
import { fetchIcal } from "@/lib/net/fetchIcal";

const ICAL = "BEGIN:VCALENDAR\nVERSION:2.0\nPRODID:x\nEND:VCALENDAR";
const url = "https://www.airbnb.com/calendar/ical/1.ics";
const resolver = async () => ["93.184.216.34"]; // avoid real DNS in unit tests

// The WHATWG Response constructor rejects some status codes (e.g. 304), so build a
// minimal stand-in exposing only what fetchIcal reads.
function response(body: string, init: { status?: number; headers?: Record<string, string> } = {}): Response {
  const status = init.status ?? 200;
  return {
    status,
    ok: status >= 200 && status < 300,
    headers: new Headers(init.headers ?? {}),
    text: async () => body,
  } as unknown as Response;
}

describe("fetchIcal", () => {
  it("returns ok with body + validators", async () => {
    const fetchImpl = vi.fn(async () =>
      response(ICAL, { status: 200, headers: { etag: '"abc"', "last-modified": "Wed, 21 Oct 2026 07:28:00 GMT" } }),
    ) as unknown as typeof fetch;

    const r = await fetchIcal(url, { fetchImpl, resolver });
    expect(r.status).toBe("ok");
    expect(r.body).toContain("VCALENDAR");
    expect(r.etag).toBe('"abc"');
    expect(r.lastModified).toBe("Wed, 21 Oct 2026 07:28:00 GMT");
  });

  it("sends conditional headers and maps 304", async () => {
    const fetchImpl = vi.fn(async (_u: string, init: RequestInit) => {
      const h = new Headers(init.headers);
      expect(h.get("if-none-match")).toBe('"abc"');
      return response("", { status: 304 });
    }) as unknown as typeof fetch;

    const r = await fetchIcal(url, { fetchImpl, resolver, etag: '"abc"' });
    expect(r.status).toBe("not-modified");
  });

  it("follows a redirect to another allowlisted host", async () => {
    const calls: string[] = [];
    const fetchImpl = vi.fn(async (u: string) => {
      calls.push(u);
      if (calls.length === 1) return response("", { status: 302, headers: { location: "https://admin.booking.com/x.ics" } });
      return response(ICAL, { status: 200 });
    }) as unknown as typeof fetch;

    const r = await fetchIcal(url, { fetchImpl, resolver });
    expect(r.status).toBe("ok");
    expect(calls).toHaveLength(2);
  });

  it("stops after too many redirects", async () => {
    const fetchImpl = vi.fn(async () =>
      response("", { status: 301, headers: { location: "https://www.airbnb.com/loop.ics" } }),
    ) as unknown as typeof fetch;

    const r = await fetchIcal(url, { fetchImpl, resolver, maxRedirects: 2 });
    expect(r.status).toBe("error");
    expect(r.error).toMatch(/redirects/);
  });

  it("refuses a redirect that points at a private address", async () => {
    const fetchImpl = vi.fn(async () =>
      response("", { status: 302, headers: { location: "http://169.254.169.254/latest/meta-data/" } }),
    ) as unknown as typeof fetch;

    const r = await fetchIcal(url, { fetchImpl, resolver });
    expect(r.status).toBe("error");
  });

  it("surfaces HTTP errors", async () => {
    const fetchImpl = vi.fn(async () => response("nope", { status: 503 })) as unknown as typeof fetch;
    const r = await fetchIcal(url, { fetchImpl, resolver });
    expect(r).toMatchObject({ status: "error", httpStatus: 503 });
  });
});
