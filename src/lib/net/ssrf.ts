import { lookup } from "node:dns/promises";
import { isIP } from "node:net";

export class SsrfBlockedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SsrfBlockedError";
  }
}

/** Only these hosts are fetched unless ICAL_HOST_ALLOWLIST=off. */
const HOST_ALLOWLIST: RegExp[] = [/(^|\.)airbnb\.[a-z.]+$/i, /(^|\.)booking\.com$/i];

type Resolver = (host: string) => Promise<string[]>;

const defaultResolver: Resolver = async (host) => {
  const results = await lookup(host, { all: true });
  return results.map((r) => r.address);
};

function ipv4IsPrivate(ip: string): boolean {
  const parts = ip.split(".").map(Number);
  if (parts.length !== 4 || parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)) return true;
  const [a, b] = parts as [number, number, number, number];
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true; // link-local + cloud metadata (169.254.169.254)
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
  if (a >= 224) return true; // multicast / reserved
  return false;
}

function ipv6IsPrivate(ip: string): boolean {
  const lower = ip.toLowerCase();
  if (lower === "::1" || lower === "::") return true;
  if (lower.startsWith("::ffff:")) {
    const mapped = lower.slice("::ffff:".length);
    return isIP(mapped) === 4 ? ipv4IsPrivate(mapped) : true;
  }
  // fc00::/7 unique-local, fe80::/10 link-local
  if (/^f[cd]/.test(lower)) return true;
  if (/^fe[89ab]/.test(lower)) return true;
  return false;
}

export function addressIsPrivate(ip: string): boolean {
  const v = isIP(ip);
  if (v === 4) return ipv4IsPrivate(ip);
  if (v === 6) return ipv6IsPrivate(ip);
  return true;
}

export interface SafeUrl {
  url: URL;
  addresses: string[];
}

/**
 * Validate a URL before fetching: http/https only, host on the allowlist (unless
 * disabled), and every resolved address must be public. Call once per redirect hop.
 */
export async function assertSafeUrl(
  raw: string,
  opts: { allowlist?: boolean; resolver?: Resolver } = {},
): Promise<SafeUrl> {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new SsrfBlockedError("invalid URL");
  }

  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new SsrfBlockedError(`unsupported scheme: ${url.protocol}`);
  }

  const host = url.hostname.replace(/^\[|\]$/g, "");
  const allowlistOn = opts.allowlist ?? process.env.ICAL_HOST_ALLOWLIST !== "off";
  if (allowlistOn && !HOST_ALLOWLIST.some((re) => re.test(host))) {
    throw new SsrfBlockedError(`host not allowed: ${host}`);
  }

  let addresses: string[];
  if (isIP(host)) {
    addresses = [host];
  } else {
    try {
      addresses = await (opts.resolver ?? defaultResolver)(host);
    } catch {
      throw new SsrfBlockedError(`DNS resolution failed for ${host}`);
    }
  }

  if (addresses.length === 0) throw new SsrfBlockedError(`no addresses for ${host}`);
  for (const ip of addresses) {
    if (addressIsPrivate(ip)) throw new SsrfBlockedError(`${host} resolves to non-public address ${ip}`);
  }

  return { url, addresses };
}
