"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import type { Overview } from "@/domain/overview";
import { apiFetch, Button, Card, CardHead, Dot, Pill, cn, timeAgo } from "@/components/ui";

export function OverviewView({ data }: { data: Overview }) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  async function run(key: string, url: string) {
    setBusy(key);
    setMsg(null);
    try {
      const r = await apiFetch<{ ran?: boolean; feedsSucceeded?: number; feedsAttempted?: number; changesDetected?: number; skippedReason?: string }>(
        url,
        { method: "POST" },
      );
      setMsg(
        r.ran === false
          ? `Skipped: ${r.skippedReason ?? "a sync is already running"}`
          : `Synced ${r.feedsSucceeded ?? 0}/${r.feedsAttempted ?? 0} feed(s), ${r.changesDetected ?? 0} change(s).`,
      );
      router.refresh();
    } catch (e) {
      setMsg(e instanceof Error ? e.message : "Failed");
    } finally {
      setBusy(null);
    }
  }

  const airbnb = data.listings.filter((l) => l.platform === "AIRBNB");
  const booking = data.listings.filter((l) => l.platform === "BOOKING");

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-xl font-bold text-ink">Overview</h1>
          <p className="mt-0.5 text-sm text-ink-muted">
            {data.timezone} · polling every {Math.round(data.pollIntervalSeconds / 60)} min
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button onClick={() => router.refresh()}>Refresh</Button>
          <Button variant="primary" loading={busy === "all"} onClick={() => run("all", "/api/sync")}>
            Sync all now
          </Button>
        </div>
      </header>

      {!data.outboundSyncEnabled ? (
        <div className="rounded-lg border border-warn/50 bg-warn/10 px-3 py-2.5 text-sm text-warn">
          <span className="font-semibold">Outbound sync is PAUSED.</span> Every calendar feed served to Airbnb and
          Booking.com is empty (fully available) right now, whatever the internal availability shows. Inbound sync,
          canonical availability, and these dashboard views are unaffected. Turn it back on in{" "}
          <span className="font-medium">Settings → Property</span> when you&apos;re ready.
        </div>
      ) : null}

      {msg ? <p className="rounded-lg border border-line bg-white px-3 py-2 text-sm text-ink">{msg}</p> : null}

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="Sync health">
          <span className="inline-flex items-center gap-2 text-lg font-semibold capitalize">
            <Dot tone={data.overallHealth} />
            {data.overallHealth === "error" ? "attention" : data.overallHealth}
          </span>
        </Stat>
        <Stat label="Open conflicts">
          <span className={cn("text-lg font-semibold", data.openConflicts > 0 ? "text-crit" : "text-ink")}>
            {data.openConflicts}
          </span>
        </Stat>
        <Stat label="Last sync">
          {data.lastSync ? (
            <span className="text-sm">
              <span className="font-semibold">{timeAgo(data.lastSync.at)}</span>
              <span className="text-ink-muted">
                {" "}
                · {data.lastSync.feedsSucceeded}/{data.lastSync.feedsAttempted} ok · {data.lastSync.changesDetected} chg
              </span>
            </span>
          ) : (
            <span className="text-sm text-ink-muted">never</span>
          )}
        </Stat>
        <Stat label="Est. propagation window">
          <span className="text-sm">
            Airbnb <b className="tabular">{data.propagation.toAirbnb}</b> · Booking{" "}
            <b className="tabular">{data.propagation.toBooking}</b>
          </span>
        </Stat>
      </div>

      <p className="text-xs text-ink-muted">{data.propagation.note}</p>

      <Card>
        <CardHead title="Rooms" sub="Canonical availability unit. Health rolls up from the listings covering each room." />
        <div className="divide-y divide-line">
          {data.rooms.map((r) => (
            <div key={r.id} className="flex items-center justify-between gap-3 px-4 py-2.5 text-sm">
              <span className="inline-flex items-center gap-2">
                <Dot tone={r.health} />
                <span className="font-medium text-ink">{r.name}</span>
              </span>
              <span className="text-ink-muted tabular">
                {r.reservedNights30} reserved night{r.reservedNights30 === 1 ? "" : "s"}
                {r.otherBlockedNights30 > 0 ? (
                  <> · {r.otherBlockedNights30} other blocked</>
                ) : null}{" "}
                / next 30d
              </span>
            </div>
          ))}
        </div>
      </Card>

      <ListingTable
        title="Airbnb listings"
        rows={airbnb}
        busy={busy}
        onSync={(id) => run(id, `/api/listings/${id}/sync`)}
      />
      <ListingTable
        title="Booking.com room-types"
        rows={booking}
        busy={busy}
        onSync={(id) => run(id, `/api/listings/${id}/sync`)}
      />
    </div>
  );
}

function Stat({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <Card className="px-4 py-3">
      <div className="text-xs font-semibold uppercase tracking-wide text-ink-muted">{label}</div>
      <div className="mt-1.5 text-ink">{children}</div>
    </Card>
  );
}

function ListingTable({
  title,
  rows,
  busy,
  onSync,
}: {
  title: string;
  rows: Overview["listings"];
  busy: string | null;
  onSync: (id: string) => void;
}) {
  if (rows.length === 0) return null;
  return (
    <Card>
      <CardHead title={title} />
      <div className="overflow-x-auto">
        <table className="w-full min-w-[720px] text-sm">
          <thead>
            <tr className="border-b border-line text-left text-[11px] uppercase tracking-wide text-ink-muted">
              <th className="px-4 py-2 font-semibold">Listing</th>
              <th className="px-4 py-2 font-semibold">Rooms</th>
              <th className="px-4 py-2 font-semibold">In feed</th>
              <th className="px-4 py-2 font-semibold">Last ok</th>
              <th className="px-4 py-2 font-semibold">Next fetch</th>
              <th className="px-4 py-2 font-semibold">Outbound</th>
              <th className="px-4 py-2" />
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {rows.map((l) => (
              <tr key={l.id} className={cn(!l.isActive && "opacity-50")}>
                <td className="px-4 py-2.5">
                  <div className="flex items-center gap-2">
                    <Dot tone={l.health} />
                    <span className="font-medium text-ink">{l.listingName}</span>
                    {l.allocationMode === "POOL" ? <Pill tone="pine">pool</Pill> : null}
                    {!l.isActive ? <Pill>paused</Pill> : null}
                  </div>
                  {l.feed?.lastError ? <div className="mt-0.5 text-xs text-crit">{l.feed.lastError}</div> : null}
                </td>
                <td className="px-4 py-2.5 text-xs text-ink-muted">{l.rooms.map((r) => r.name.split(" — ")[0]).join(", ")}</td>
                <td className="px-4 py-2.5 tabular text-ink-muted">{l.feed?.lastEventCount ?? "—"}</td>
                <td className="px-4 py-2.5 text-ink-muted">{timeAgo(l.feed?.lastSuccessAt ?? null)}</td>
                <td className="px-4 py-2.5 text-ink-muted">
                  {l.feed?.nextFetchAt ? timeAgo(l.feed.nextFetchAt) : "—"}
                </td>
                <td className="px-4 py-2.5 text-xs text-ink-muted">
                  {l.outbound ? `${l.outbound.rangeCount} range(s) · ${timeAgo(l.outbound.generatedAt)}` : "not built"}
                </td>
                <td className="px-4 py-2.5 text-right">
                  <Button loading={busy === l.id} onClick={() => onSync(l.id)}>
                    Sync now
                  </Button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}
