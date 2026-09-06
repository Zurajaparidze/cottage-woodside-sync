"use client";

import { Activity, CalendarRange, Clock, TrendingUp } from "lucide-react";
import { MetricCard, SectionHeading, StatusBadge, Surface } from "@/components/ds";
import { MIN_HISTORY_DAYS_FOR_PACE } from "@/domain/analytics/config";
import type { AnalyticsOverview } from "@/domain/analytics/types";

const fmtSigned = (n: number): string => (n > 0 ? `+${n}` : `${n}`);
const fmtDate = (iso: string | null): string =>
  iso
    ? new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" })
    : "—";

/**
 * Phase 1 analytics band on the Overview page. Rendered as a sibling BELOW the
 * existing command-center content (see (dash)/page.tsx) — it does not touch or
 * restyle anything above it. Uses only the shared design-system primitives so it
 * inherits the forest / cream / Fraunces language.
 *
 * Every "insufficient history" / "unavailable" branch is shown in plain words,
 * never as blank space or a fabricated number.
 */
export function OverviewAnalyticsSection({ data }: { data: AnalyticsOverview }) {
  const { occupancy, pace, leadTime, quality } = data;

  const occHint =
    occupancy.source === "snapshot"
      ? `From the ${fmtDate(occupancy.asOfDate)} snapshot · ${occupancy.timezone}`
      : "Live from current availability — first daily snapshot not captured yet";

  return (
    <section className="mt-10 border-t border-border pt-8">
      <div className="mb-6">
        <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-ink-subtle">Analytics · Phase 1</p>
        <h2 className="mt-1 font-display text-2xl font-medium tracking-tight text-ink">Occupancy &amp; booking pace</h2>
      </div>

      {/* ── Occupancy outlook ── */}
      <SectionHeading title="Occupancy outlook" hint={occHint} />
      <div className="grid gap-4 sm:grid-cols-3">
        {occupancy.windows.map((w) => (
          <MetricCard
            key={w.windowDays}
            label={`Next ${w.windowDays} days`}
            value={`${w.all.occupancyPct}%`}
            icon={CalendarRange}
            tone="highlight"
            sub={
              <>
                {w.all.occupied}/{w.all.roomNights} room-nights booked
                <br />
                <span className="text-ink-subtle">
                  weekday {w.weekday.occupancyPct}% · weekend {w.weekend.occupancyPct}%
                  {w.all.blocked > 0 ? ` · ${w.all.blocked} held` : ""}
                </span>
              </>
            }
          />
        ))}
      </div>

      {/* ── Booking pace ── */}
      <div className="mt-8">
        <SectionHeading
          title="Booking pace"
          hint="Net room-nights that flipped to booked, per trailing window, vs the prior equal period"
        />
        {pace.insufficientHistory ? (
          <Surface className="flex items-start gap-3 p-5">
            <span className="mt-0.5 grid h-8 w-8 shrink-0 place-items-center rounded-xl bg-surface-sunken text-ink-subtle">
              <Activity className="h-4 w-4" strokeWidth={2} />
            </span>
            <div className="text-sm text-ink-muted">
              <span className="font-medium text-ink">Baseline still forming</span> — {pace.historyDays} day
              {pace.historyDays === 1 ? "" : "s"} of history so far. Booking pace needs at least{" "}
              {MIN_HISTORY_DAYS_FOR_PACE} daily snapshots before it can compare periods; the daily job builds this up
              automatically.
            </div>
          </Surface>
        ) : (
          <div className="grid gap-4 sm:grid-cols-3">
            {pace.windows.map((w) => {
              if (w.status === "insufficient_history") {
                return (
                  <Surface key={w.windowDays} className="p-5">
                    <span className="text-[11px] font-semibold uppercase tracking-[0.12em] text-ink-subtle">
                      Trailing {w.windowDays} days
                    </span>
                    <div className="mt-4 font-display text-[22px] font-medium leading-tight text-ink-subtle">
                      Not enough history yet
                    </div>
                    <div className="mt-2 text-[13px] text-ink-muted">
                      needs a snapshot ≥ {w.needDays} days old
                    </div>
                  </Surface>
                );
              }
              const t = w.trailing!;
              return (
                <MetricCard
                  key={w.windowDays}
                  label={`Trailing ${w.windowDays} days`}
                  value={fmtSigned(t.net)}
                  icon={TrendingUp}
                  tone={t.net > 0 ? "healthy" : t.net < 0 ? "critical" : "neutral"}
                  emphasize={t.net !== 0}
                  sub={
                    <>
                      {t.flippedToBooked} booked − {t.flippedToAvailable} freed
                      <br />
                      <span className="text-ink-subtle">
                        {w.deltaVsPrior == null
                          ? "no prior period yet for comparison"
                          : `${fmtSigned(w.deltaVsPrior)} vs prior ${w.windowDays}d (${fmtSigned(w.prior!.net)})`}
                      </span>
                    </>
                  }
                />
              );
            })}
          </div>
        )}
      </div>

      {/* ── Lead time (only if the data supports it) ── */}
      <div className="mt-8">
        <SectionHeading title="Booking lead time" hint="Days between a reservation being created and check-in" />
        {leadTime.available ? (
          <Surface className="p-5">
            <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
              <span className="font-display text-[28px] font-medium tabular-nums text-ink">
                {leadTime.medianDays ?? "—"}
              </span>
              <span className="text-sm text-ink-muted">median days · {leadTime.sampleSize} reservations</span>
            </div>
            <div className="mt-4 flex flex-wrap gap-2">
              {leadTime.buckets!.map((b) => (
                <span
                  key={b.label}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-surface-sunken/60 px-2.5 py-1 text-xs tabular-nums text-ink-muted"
                >
                  {b.label}
                  <span className="font-semibold text-ink">{b.count}</span>
                </span>
              ))}
            </div>
          </Surface>
        ) : (
          <Surface className="flex items-start gap-3 p-5">
            <span className="mt-0.5 grid h-8 w-8 shrink-0 place-items-center rounded-xl bg-surface-sunken text-ink-subtle">
              <Clock className="h-4 w-4" strokeWidth={2} />
            </span>
            <div className="text-sm text-ink-muted">
              <span className="font-medium text-ink">Lead-time distribution unavailable</span> — {leadTime.reason}.
            </div>
          </Surface>
        )}
      </div>

      {/* ── Freshness footer ── */}
      <p className="mt-6 flex flex-wrap items-center gap-2 text-xs text-ink-subtle">
        {quality.hasAnySnapshot ? (
          <>
            <StatusBadge tone={quality.stale ? "warning" : "healthy"} size="sm" dot>
              {quality.stale ? "stale" : "fresh"}
            </StatusBadge>
            Snapshot data as of {fmtDate(quality.lastCaptureDate)} · {quality.historyDays} day
            {quality.historyDays === 1 ? "" : "s"} of history
            {quality.ageHours != null ? ` · captured ${Math.round(quality.ageHours)}h ago` : ""}
            {" · "}coverage: Airbnb {quality.coverage.airbnb ? "✓" : "—"} · Booking {quality.coverage.booking ? "✓" : "—"}
          </>
        ) : (
          <>
            <StatusBadge tone="neutral" size="sm" dot>
              pending
            </StatusBadge>
            No daily snapshot captured yet — the history series starts on the next scheduled run (03:00 Asia/Tbilisi).
          </>
        )}
      </p>
    </section>
  );
}
