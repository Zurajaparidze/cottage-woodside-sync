/** Parsing helpers for the Settings › Pricing manual-entry fields. */

/** Max manual price, in minor units — matches the /api/prices cap (1,000,000 major). */
export const MAX_PRICE_MINOR = 100_000_00;

/**
 * Parse a price typed into a text field into integer minor units.
 *
 * Tolerates the way people actually type prices: a leading currency symbol,
 * thousands separators, and surrounding whitespace ("$1,250", " 150 ").
 * Returns `null` for anything that is not a single positive number — crucially
 * including the empty string (`Number("")` is `0`, which previously slipped
 * through as a silent $0 price).
 */
export function parsePriceToMinor(input: string): number | null {
  const cleaned = input.trim().replace(/^[$€£₾]\s?/, "").replace(/[,\s]/g, "");
  if (!/^\d+(\.\d{1,2})?$/.test(cleaned)) return null;
  const n = Number(cleaned);
  if (!Number.isFinite(n) || n <= 0) return null;
  return Math.round(n * 100);
}

export const minorToMajorString = (minor: number): string => (minor / 100).toString();
