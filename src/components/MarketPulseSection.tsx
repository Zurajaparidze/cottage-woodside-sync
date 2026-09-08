"use client";

import Link from "next/link";
import { Compass, Telescope } from "lucide-react";
import { SectionHeading, StatusBadge, Surface } from "@/components/ds";
import type { MarketPulse } from "@/domain/market";

const fmtMoney = (minor: number, currency: string) =>
  `${(minor / 100).toLocaleString(undefined, { maximumFractionDigits: 0 })} ${currency}`;

/**
 * Phase 3 "Market Pulse" band on Overview — a sibling section BELOW everything
 * else (see (dash)/page.tsx). Touches nothing above it.
 *
 * It shows numbers ONLY when there is enough real, manually-logged competitor
 * data to be honest about. With none / too few comparables it shows a plain
 * "add comparables" prompt, never empty charts or zeros dressed as data. Every
 * figure carries the date it was actually observed — no interpolation, no
 * assumed freshness.
 */
export function MarketPulseSection({ data }: { data: MarketPulse }) {
  return (
    <section className="mt-10 border-t border-border pt-8">
      <div className="mb-6">
        <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-ink-subtle">Market · Phase 3</p>
        <h2 className="mt-1 font-display text-2xl font-medium tracking-tight text-ink">Market Pulse</h2>
      </div>

      <SectionHeading
        title="Comparable properties"
        hint="Manually curated — no data is collected from Airbnb or Booking.com. Figures come only from prices the admin has logged."
        action={
          <Link
            href="/settings"
            className="shrink-0 rounded-lg border border-border px-2.5 py-1.5 text-xs font-semibold text-ink-muted transition-colors hover:text-ink"
          >
            Manage competitors
          </Link>
        }
      />

      {data.status === "insufficient" ? (
        <Surface className="flex items-start gap-3 p-5">
          <span className="mt-0.5 grid h-8 w-8 shrink-0 place-items-center rounded-xl bg-surface-sunken text-ink-subtle">
            <Compass className="h-4 w-4" strokeWidth={2} />
          </span>
          <div className="text-sm text-ink-muted">
            <span className="font-medium text-ink">Market comparison not available yet</span>
            <p className="mt-1">{data.message}</p>
            {data.activeTrackedCount > 0 ? (
              <p className="mt-2 text-xs text-ink-subtle">
                {data.activeTrackedCount} tracked · {data.includedCount} score as comparable ·{" "}
                {data.withObservationCount} with a logged price
              </p>
            ) : null}
          </div>
        </Surface>
      ) : (
        <>
          <div className="grid gap-4 sm:grid-cols-3">
            <Surface className="p-5">
              <span className="text-[11px] font-semibold uppercase tracking-[0.12em] text-ink-subtle">
                Comparables counted
              </span>
              <div className="mt-3 font-display text-[26px] font-medium leading-none text-ink tabular-nums">
                {data.priceStats!.sampleSize}
              </div>
              <div className="mt-2 text-[13px] text-ink-muted">
                of {data.activeTrackedCount} tracked · {data.includedCount} comparable
              </div>
            </Surface>
            <Surface className="p-5">
              <span className="text-[11px] font-semibold uppercase tracking-[0.12em] text-ink-subtle">
                Observed range ({data.priceStats!.currency})
              </span>
              <div className="mt-3 font-display text-[22px] font-medium leading-tight text-ink tabular-nums">
                {fmtMoney(data.priceStats!.minMinor, data.priceStats!.currency)} –{" "}
                {fmtMoney(data.priceStats!.maxMinor, data.priceStats!.currency)}
              </div>
              <div className="mt-2 text-[13px] text-ink-muted">
                median {fmtMoney(data.priceStats!.medianMinor, data.priceStats!.currency)}
                {Object.keys(data.otherCurrencyCounts).length > 0 ? (
                  <>
                    {" · "}
                    {Object.entries(data.otherCurrencyCounts)
                      .map(([c, n]) => `${n} in ${c} not combined`)
                      .join(", ")}
                  </>
                ) : null}
              </div>
            </Surface>
            <Surface className="p-5">
              <span className="text-[11px] font-semibold uppercase tracking-[0.12em] text-ink-subtle">Freshness</span>
              <div className="mt-3 font-display text-[22px] font-medium leading-tight text-ink tabular-nums">
                last checked {data.freshestAgeDays}d ago
              </div>
              <div className="mt-2 text-[13px] text-ink-muted">oldest observation {data.stalestAgeDays}d old</div>
            </Surface>
          </div>

          <ul className="mt-4 divide-y divide-border rounded-xl border border-border">
            {data.observations.map((o) => (
              <li key={o.competitorId} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2.5 text-sm">
                <span className="font-medium text-ink">{o.competitorName}</span>
                <StatusBadge
                  tone={o.comparabilityBucket === "STRONG" ? "healthy" : o.comparabilityBucket === "MODERATE" ? "highlight" : "neutral"}
                  size="sm"
                >
                  {o.comparabilityBucket.toLowerCase()} {o.comparabilityScore.toFixed(2)}
                </StatusBadge>
                <span className="tabular-nums text-ink">{fmtMoney(o.amountMinor, o.currency)}</span>
                <span className="text-ink-subtle tabular-nums">
                  observed {o.observedOn} · {o.ageDays}d ago
                  {o.stale ? <span className="ml-1 text-terracotta">stale</span> : null}
                </span>
              </li>
            ))}
          </ul>

          <p className="mt-3 flex items-center gap-2 text-xs text-ink-subtle">
            <Telescope className="h-3.5 w-3.5" strokeWidth={2} />
            {data.message}
          </p>
        </>
      )}

      <p className="mt-4 text-xs text-ink-subtle">
        Not wired into the revenue engine — <code>underpriced_vs_market</code> and <code>high_market_demand</code> stay
        deferred. This section only displays the manually-logged catalog.
      </p>
    </section>
  );
}
