import { assertSafeUrl } from "./ssrf";

export interface FetchIcalResult {
  status: "ok" | "not-modified" | "error";
  body?: string;
  etag?: string | null;
  lastModified?: string | null;
  httpStatus?: number;
  error?: string;
}

export interface FetchIcalOptions {
  etag?: string | null;
  lastModified?: string | null;
  /** injectable for tests */
  fetchImpl?: typeof fetch;
  /** injectable DNS resolver, passed through to the SSRF check */
  resolver?: (host: string) => Promise<string[]>;
  timeoutMs?: number;
  maxRedirects?: number;
}

const DEFAULT_TIMEOUT_MS = 20_000;
const DEFAULT_MAX_REDIRECTS = 3;
const UA = "WoodsideSync/0.1 (+personal calendar sync)";

/**
 * Fetch an iCal feed with conditional headers, manual redirect handling, an
 * overall timeout, and an SSRF check on every hop.
 */
export async function fetchIcal(rawUrl: string, opts: FetchIcalOptions = {}): Promise<FetchIcalResult> {
  const doFetch = opts.fetchImpl ?? fetch;
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxRedirects = opts.maxRedirects ?? DEFAULT_MAX_REDIRECTS;

  let currentUrl = rawUrl;

  try {
    for (let hop = 0; hop <= maxRedirects; hop++) {
      await assertSafeUrl(currentUrl, opts.resolver ? { resolver: opts.resolver } : {});

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      let res: Response;
      try {
        const headers: Record<string, string> = {
          Accept: "text/calendar, text/plain;q=0.9, */*;q=0.5",
          "User-Agent": UA,
        };
        if (hop === 0 && opts.etag) headers["If-None-Match"] = opts.etag;
        if (hop === 0 && opts.lastModified) headers["If-Modified-Since"] = opts.lastModified;

        res = await doFetch(currentUrl, {
          method: "GET",
          redirect: "manual",
          signal: controller.signal,
          headers,
        });
      } finally {
        clearTimeout(timer);
      }

      if (res.status === 304) return { status: "not-modified", httpStatus: 304 };

      if (res.status >= 300 && res.status < 400) {
        const location = res.headers.get("location");
        if (!location) return { status: "error", httpStatus: res.status, error: "redirect without Location" };
        currentUrl = new URL(location, currentUrl).toString();
        continue;
      }

      if (!res.ok) return { status: "error", httpStatus: res.status, error: `HTTP ${res.status}` };

      const body = await res.text();
      return {
        status: "ok",
        body,
        httpStatus: res.status,
        etag: res.headers.get("etag"),
        lastModified: res.headers.get("last-modified"),
      };
    }
    return { status: "error", error: `too many redirects (> ${maxRedirects})` };
  } catch (err) {
    if (err instanceof Error && err.name === "AbortError") {
      return { status: "error", error: "request timed out" };
    }
    return { status: "error", error: err instanceof Error ? err.message : String(err) };
  }
}
