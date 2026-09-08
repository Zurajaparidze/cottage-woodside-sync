import type { PrismaClient } from "@prisma/client";
import { DateTime } from "luxon";
import { isoFromDb } from "@/lib/dates";
import { listCompetitors, type CompetitorView } from "./catalog";
import { MARKET_STALE_DAYS, MIN_COMPARABLES_FOR_PULSE } from "./config";
import type { MarketPulse, MarketPulseObservation, MarketPulsePriceStats } from "./types";

const daysBetween = (fromIso: string, toIso: string): number =>
  Math.round((Date.parse(`${toIso}T00:00:00Z`) - Date.parse(`${fromIso}T00:00:00Z`)) / 86_400_000);

function median(sortedMinor: number[]): number {
  const n = sortedMinor.length;
  if (n === 0) return 0;
  const mid = Math.floor(n / 2);
  return n % 2 ? sortedMinor[mid]! : Math.round((sortedMinor[mid - 1]! + sortedMinor[mid]!) / 2);
}

/**
 * Market Pulse — a read-only summary of the manually-logged competitor prices.
 *
 * Honesty rules:
 *  - counts only ENABLED competitors that are scored-in (or pinned) AND have a
 *    real logged observation;
 *  - the range / median are computed only from actual observations, never
 *    interpolated, and always carry the date they were observed;
 *  - currencies are never combined — stats are for the largest single-currency
 *    group, with the other-currency counts reported separately;
 *  - below MIN_COMPARABLES_FOR_PULSE it returns status "insufficient" with a
 *    plain instruction, not empty numbers.
 */
export async function buildMarketPulse(prisma: PrismaClient, opts: { now?: Date } = {}): Promise<MarketPulse> {
  const now = opts.now ?? new Date();
  const cfg = await prisma.propertyConfig.findFirst({ select: { timezone: true } });
  const timezone = cfg?.timezone ?? "Asia/Tbilisi";
  const today = DateTime.fromJSDate(now, { zone: "utc" }).setZone(timezone).toISODate() ?? isoFromDb(now);

  const all = await listCompetitors(prisma);
  const active = all.filter((c) => c.enabled);
  const included = active.filter((c) => c.comparability.included);
  const withObs = included.filter((c) => c.latestObservation != null);

  const base = {
    activeTrackedCount: active.length,
    includedCount: included.length,
    withObservationCount: withObs.length,
  };

  const insufficient = (message: string): MarketPulse => ({
    status: "insufficient",
    ...base,
    priceStats: null,
    otherCurrencyCounts: {},
    observations: [],
    freshestAgeDays: null,
    stalestAgeDays: null,
    message,
  });

  if (active.length === 0) {
    return insufficient("Add comparable properties in Settings › Competitors to unlock market comparison.");
  }
  if (included.length === 0) {
    return insufficient(
      `${active.length} competitor${active.length === 1 ? "" : "s"} tracked, but none score as comparable yet — improve their profiles or pin the ones you trust.`,
    );
  }
  if (withObs.length < MIN_COMPARABLES_FOR_PULSE) {
    return insufficient(
      `${included.length} comparable propert${included.length === 1 ? "y" : "ies"} selected, ${withObs.length} with a logged price — log an observed price for at least ${MIN_COMPARABLES_FOR_PULSE - withObs.length} more to show a market range.`,
    );
  }

  // one row per included competitor: its latest observation
  const rows: (MarketPulseObservation & { view: CompetitorView })[] = withObs.map((c) => {
    const o = c.latestObservation!;
    const ageDays = Math.max(0, daysBetween(o.observedOn, today));
    return {
      competitorId: c.id,
      competitorName: c.name,
      amountMinor: o.amountMinor,
      currency: o.currency,
      observedOn: o.observedOn,
      ageDays,
      stale: ageDays > MARKET_STALE_DAYS,
      comparabilityScore: c.comparability.score,
      comparabilityBucket: c.comparability.bucket,
      view: c,
    };
  });

  // group by currency; stats are for the LARGEST group only (never combine currencies)
  const byCurrency = new Map<string, typeof rows>();
  for (const r of rows) (byCurrency.get(r.currency) ?? byCurrency.set(r.currency, []).get(r.currency)!).push(r);
  const groups = [...byCurrency.entries()].sort((a, b) => b[1].length - a[1].length);
  const [primaryCurrency, primaryRows] = groups[0]!;

  if (primaryRows.length < MIN_COMPARABLES_FOR_PULSE) {
    return insufficient(
      `${withObs.length} logged prices, but no single currency has ${MIN_COMPARABLES_FOR_PULSE} — add more comparables priced in the same currency (currencies are never combined).`,
    );
  }

  const amounts = primaryRows.map((r) => r.amountMinor).sort((a, b) => a - b);
  const priceStats: MarketPulsePriceStats = {
    currency: primaryCurrency,
    minMinor: amounts[0]!,
    maxMinor: amounts[amounts.length - 1]!,
    medianMinor: median(amounts),
    sampleSize: amounts.length,
  };

  const otherCurrencyCounts: Record<string, number> = {};
  for (const [cur, grp] of groups.slice(1)) otherCurrencyCounts[cur] = grp.length;

  const ages = rows.map((r) => r.ageDays);
  const freshestAgeDays = Math.min(...ages);
  const stalestAgeDays = Math.max(...ages);

  const observations: MarketPulseObservation[] = [...rows]
    .sort((a, b) => a.ageDays - b.ageDays)
    .map(({ view: _view, ...o }) => o);

  const otherNote =
    Object.keys(otherCurrencyCounts).length > 0
      ? ` (${Object.entries(otherCurrencyCounts).map(([c, n]) => `${n} in ${c}`).join(", ")} not combined)`
      : "";

  const message =
    `${priceStats.sampleSize} comparable${priceStats.sampleSize === 1 ? "" : "s"} in ${primaryCurrency}${otherNote}. ` +
    `Observed range ${(priceStats.minMinor / 100).toLocaleString()}–${(priceStats.maxMinor / 100).toLocaleString()} ${primaryCurrency}, ` +
    `median ${(priceStats.medianMinor / 100).toLocaleString()}. ` +
    `Freshest observation ${freshestAgeDays} day${freshestAgeDays === 1 ? "" : "s"} old, oldest ${stalestAgeDays} day${stalestAgeDays === 1 ? "" : "s"} old.`;

  return {
    status: "ok",
    ...base,
    priceStats,
    otherCurrencyCounts,
    observations,
    freshestAgeDays,
    stalestAgeDays,
    message,
  };
}
