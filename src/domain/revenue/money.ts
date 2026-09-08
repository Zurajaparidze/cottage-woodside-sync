/** Minor-unit (integer) money helpers. Prices are stored as integer minor units. */

const SYMBOL: Record<string, string> = { USD: "$", EUR: "€", GBP: "£", GEL: "₾" };

/** The symbol for a currency code, or "" if unknown (formatMoney then suffixes the code). */
export const currencySymbol = (currency: string): string => SYMBOL[currency] ?? "";

export function formatMoney(amountMinor: number, currency: string): string {
  const major = amountMinor / 100;
  const sym = SYMBOL[currency] ?? "";
  const n = Number.isInteger(major) ? major.toString() : major.toFixed(2);
  return sym ? `${sym}${n}` : `${n} ${currency}`;
}

/** Round a minor-unit amount to a whole currency unit (…00). */
export const roundToUnit = (amountMinor: number): number => Math.round(amountMinor / 100) * 100;

export const signed = (n: number): string => (n > 0 ? `+${n}` : `${n}`);
