export type LogLevel = "info" | "warn" | "error";

const URL_RE = /\bhttps?:\/\/[^\s"'\\]+/gi;
const SECRET_KEY_RE = /url|secret|token|password|authorization|cookie/i;

/** Strip URLs and obvious secret-valued keys before anything is logged or persisted. */
export function redact(value: unknown): unknown {
  if (typeof value === "string") return value.replace(URL_RE, "[redacted-url]");
  if (Array.isArray(value)) return value.map(redact);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([k, v]) => [
        k,
        SECRET_KEY_RE.test(k) ? "[redacted]" : redact(v),
      ]),
    );
  }
  return value;
}

/** Redact URLs from a plain string (for values stored in the DB, not just logs). */
export const redactStr = (s: string): string => (redact(s) as string) ?? "";

export function log(level: LogLevel, msg: string, extra: Record<string, unknown> = {}): void {
  const line = JSON.stringify({
    ts: new Date().toISOString(),
    level,
    msg,
    ...(redact(extra) as Record<string, unknown>),
  });
  if (level === "error") console.error(line);
  else console.log(line);
}
