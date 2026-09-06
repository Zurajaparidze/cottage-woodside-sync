"use client";

import type { ReactNode } from "react";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { CheckCircle2, DoorOpen, GaugeCircle, LineChart, Newspaper, Percent, TriangleAlert } from "lucide-react";
import { apiFetch, timeAgo } from "@/components/ui";
import {
  AlertCard,
  Brief,
  ChannelBadge,
  ConflictCard,
  MetricCard,
  RoadmapCard,
  RoomCard,
  SectionHeading,
  StatusBadge,
  Surface,
  cn,
  type Tone,
} from "@/components/ds";
import type { CommandCenter } from "@/domain/commandCenter";

const HEALTH_TONE: Record<"healthy" | "degraded" | "error", Tone> = {
  healthy: "healthy",
  degraded: "highlight",
  error: "critical",
};
const HEALTH_WORD: Record<"healthy" | "degraded" | "error", string> = {
  healthy: "Healthy",
  degraded: "Degraded",
  error: "Attention",
};

function statement(d: CommandCenter): string {
  const parts: string[] = [];
  parts.push(
    d.totalRooms === 0
      ? "No rooms configured yet."
      : d.availableToday <= 0
        ? "Full house tonight."
        : d.availableToday === 1
          ? "One room open tonight."
          : `${d.availableToday} rooms open tonight.`,
  );
  if (d.openConflicts > 0)
    parts.push(`${d.openConflicts} booking ${d.openConflicts === 1 ? "conflict" : "conflicts"} to resolve.`);
  if (!d.outboundSyncEnabled) parts.push("Outbound sync is paused.");
  if (d.feedIssues.length)
    parts.push(
      d.feedIssues.length === 1 ? "One feed needs attention." : `${d.feedIssues.length} feeds need attention.`,
    );
  return parts.join(" ");
}

export function OverviewView({ data: d }: { data: CommandCenter }) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);

  async function resolveConflict(id: string) {
    setBusy(`c:${id}`);
    try {
      await apiFetch(`/api/conflicts/${id}`, { method: "PATCH", body: JSON.stringify({ status: "RESOLVED" }) });
      router.refresh();
    } catch {
      /* surfaced on the conflicts screen */
    } finally {
      setBusy(null);
    }
  }
  async function retryFeed(id: string) {
    setBusy(`f:${id}`);
    try {
      await apiFetch(`/api/listings/${id}/sync`, { method: "POST" });
      router.refresh();
    } catch {
      /* stays flagged until it succeeds */
    } finally {
      setBusy(null);
    }
  }

  const dateLabel = new Date(`${d.todayIso}T00:00:00`).toLocaleDateString("en-GB", {
    weekday: "long",
    day: "numeric",
    month: "long",
  });
  const hasAlerts = d.conflicts.length > 0 || d.feedIssues.length > 0 || !d.outboundSyncEnabled;

  return (
    <div className="space-y-9">
      <Brief
        eyebrow={`${dateLabel} · ${d.timezone}`}
        title={statement(d)}
        stats={[
          { label: `Occupancy · next ${d.horizonDays}d`, value: `${d.occupancyPct}%` },
          { label: "Available tonight", value: `${Math.max(0, d.availableToday)} / ${d.totalRooms}` },
        ]}
      />

      {/* ── KPI row ── */}
      <section>
        <SectionHeading
          title="At a glance"
          hint={
            d.lastSync
              ? `Last sync ${timeAgo(d.lastSync.atIso)} · ${d.lastSync.feedsSucceeded}/${d.lastSync.feedsAttempted} feeds · ${d.lastSync.changesDetected} change(s)`
              : "No sync recorded yet"
          }
        />
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <MetricCard
            label="Sync health"
            icon={GaugeCircle}
            tone={HEALTH_TONE[d.syncHealth.status]}
            emphasize
            value={HEALTH_WORD[d.syncHealth.status]}
            sub={`${d.syncHealth.okFeeds} / ${d.syncHealth.totalFeeds} feeds ok`}
          />
          <MetricCard
            label="Open conflicts"
            icon={TriangleAlert}
            tone={d.openConflicts > 0 ? "critical" : "healthy"}
            emphasize
            value={d.openConflicts}
            sub={d.openConflicts > 0 ? "needs resolution" : "none"}
            href="/conflicts"
          />
          <MetricCard
            label={`Occupancy · ${d.horizonDays}d`}
            icon={Percent}
            tone="highlight"
            value={`${d.occupancyPct}%`}
            sub={`${d.occupiedRoomNights} of ${d.totalRoomNights} room-nights`}
            href="/inventory"
          />
          <MetricCard
            label="Occupied today"
            icon={DoorOpen}
            tone="neutral"
            value={`${d.occupiedToday} / ${d.totalRooms}`}
            sub={`${Math.max(0, d.availableToday)} available`}
            href="/inventory"
          />
        </div>
      </section>

      {/* ── Critical alerts ── */}
      <section>
        <SectionHeading title="Needs attention" hint={hasAlerts ? "Ordered by urgency" : undefined} />
        {hasAlerts ? (
          <div className="space-y-4">
            {d.conflicts.map((c) => (
              <ConflictCard
                key={c.id}
                conflict={{
                  id: c.id,
                  roomName: c.roomName,
                  overlapStart: c.overlapStart,
                  overlapEnd: c.overlapEnd,
                  detectedAt: timeAgo(c.detectedAtIso),
                  sideA: c.sideA,
                  sideB: c.sideB,
                }}
                onResolve={resolveConflict}
                resolving={busy === `c:${c.id}`}
              />
            ))}
            {!d.outboundSyncEnabled ? (
              <AlertCard
                tone="warning"
                title="Outbound sync is paused"
                what="Airbnb and Booking.com are being served an empty calendar — real blocks do not propagate to the channels."
                why="a genuine reservation on one platform will not block the other while this is off."
                action={{ label: "Open Settings", href: "/settings" }}
              />
            ) : null}
            {d.feedIssues.map((f) => (
              <AlertCard
                key={f.listingId}
                tone="critical"
                title={`${f.platform === "AIRBNB" ? "Airbnb" : "Booking.com"} feed failing — ${f.listingName}`}
                what={`${f.error}${f.consecutiveFailures > 1 ? ` (${f.consecutiveFailures} consecutive)` : ""}. Last success ${f.lastSuccessAtIso ? timeAgo(f.lastSuccessAtIso) : "never"}.`}
                why="new reservations on this listing are not being imported."
                action={{ label: "Retry now", onClick: () => retryFeed(f.listingId), loading: busy === `f:${f.listingId}` }}
              />
            ))}
          </div>
        ) : (
          <Surface className="flex items-center gap-2.5 p-4 text-sm text-ink-muted">
            <CheckCircle2 className="h-4 w-4 text-sage" strokeWidth={2.25} />
            No conflicts, no failing feeds, outbound sync is live.
          </Surface>
        )}
      </section>

      {/* ── Room status grid ── */}
      <section>
        <SectionHeading
          title="Rooms"
          hint={`Occupancy over the next ${d.horizonDays} days, from canonical availability`}
        />
        {d.rooms.length ? (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {d.rooms.map((r) => (
              <RoomCard key={r.id} name={r.name} days={r.days} channels={r.channels} href="/calendar" />
            ))}
          </div>
        ) : (
          <Surface className="p-4 text-sm text-ink-muted">No rooms configured — add them in Settings → Rooms.</Surface>
        )}
      </section>

      {/* ── Channel status ── */}
      <section>
        <SectionHeading title="Channels" hint="Connection health per platform, from feed state" />
        <div className="grid gap-4 sm:grid-cols-2">
          {d.channels.map((c) => (
            <Surface key={c.platform} className="p-5">
              <div className="flex items-center justify-between">
                <ChannelBadge channel={c.platform} size="md" />
                <StatusBadge tone={HEALTH_TONE[c.status]} dot>
                  {c.status === "healthy" ? "Connected" : c.status === "degraded" ? "Stale" : "Error"}
                </StatusBadge>
              </div>
              <dl className="mt-4 grid grid-cols-3 gap-3">
                <ChannelStat label="Listings" value={c.listings} />
                <ChannelStat label="Failing" value={c.failing} bad={c.failing > 0} />
                <ChannelStat label="Last sync" value={c.lastSuccessAtIso ? timeAgo(c.lastSuccessAtIso) : "never"} />
              </dl>
            </Surface>
          ))}
        </div>
      </section>

      {/* ── Roadmap (placeholders — no data source yet) ── */}
      <section>
        <SectionHeading
          title="Roadmap"
          hint="Planned — no data source is connected yet, so nothing is shown rather than guessed"
        />
        <div className="grid gap-4 sm:grid-cols-2">
          <RoadmapCard
            title="Mestia Market Intelligence"
            icon={LineChart}
            description="Once a market data source is connected, this will show how this property's rates and open dates compare to similar cabins around Mestia, and flag high-demand windows worth pricing into."
            willShow={[
              "Comparable nightly rates for similar cabins nearby",
              "Area demand & search-interest trend",
              "High-demand date windows to price up",
              "Suggested minimum-stay adjustments",
            ]}
          />
          <RoadmapCard
            title="Platform Updates"
            icon={Newspaper}
            description="Airbnb and Booking.com host announcements that affect this property — policy, payout timing, and calendar-sync / API changes. No feed is wired up yet, so nothing is listed."
            willShow={[
              "Airbnb host policy & payout changes",
              "Booking.com extranet / connectivity notices",
              "iCal & API deprecations that affect sync",
              "Regional short-let regulation updates",
            ]}
          />
        </div>
      </section>
    </div>
  );
}

function ChannelStat({ label, value, bad }: { label: string; value: ReactNode; bad?: boolean }) {
  return (
    <div>
      <dd className={cn("font-display text-xl font-medium leading-none tabular-nums", bad ? "text-danger" : "text-ink")}>
        {value}
      </dd>
      <dt className="mt-1.5 text-[11px] font-medium uppercase tracking-[0.1em] text-ink-subtle">{label}</dt>
    </div>
  );
}
