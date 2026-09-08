"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { X } from "lucide-react";
import { SectionHeading, StatusBadge, Surface, cn } from "@/components/ds";
import { apiFetch } from "@/components/ui";
import type { HeatCell, HeatmapDay, HeatmapPlatformRec, RevenueOverview } from "@/domain/revenue";

const PLATFORM_LABEL: Record<string, string> = { AIRBNB: "Airbnb", BOOKING: "Booking.com" };

const CELL: Record<HeatCell, { cls: string; label: string }> = {
  raise: { cls: "bg-sage/25 border-sage/50 text-pine", label: "Raise" },
  reduce: { cls: "bg-terracotta/15 border-terracotta/35 text-terracotta", label: "Reduce" },
  review: { cls: "bg-channel-booking/12 border-channel-booking/30 text-channel-booking", label: "Review" },
  hold: { cls: "bg-card border-border text-ink-muted", label: "Hold" },
  insufficient: { cls: "border-dashed border-border bg-surface-sunken/40 text-ink-subtle", label: "Insufficient data" },
};

const weekdayLabel = (iso: string) =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-US", { weekday: "short", timeZone: "UTC" });

function RecLine({
  rec,
  busy,
  onAct,
}: {
  rec: HeatmapPlatformRec;
  busy: string | null;
  onAct: (id: string, action: "approve" | "dismiss") => void;
}) {
  return (
    <li className="rounded-lg border border-border bg-surface-sunken/40 p-2">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
        {rec.platform ? (
          <span className="rounded bg-card px-1.5 py-0.5 font-semibold text-ink-subtle">{PLATFORM_LABEL[rec.platform]}</span>
        ) : (
          <span className="rounded bg-card px-1.5 py-0.5 font-semibold text-ink-subtle">no price set</span>
        )}
        <span className="tabular-nums text-ink">→ {rec.recommendedLabel}</span>
        <span className="text-ink-subtle">({rec.confidence.toLowerCase()})</span>
      </div>
      <ul className="mt-1 space-y-0.5 text-xs text-ink-muted">
        {rec.reasons.slice(0, 2).map((r, i) => (
          <li key={i}>• {r}</li>
        ))}
      </ul>
      <div className="mt-1.5 flex gap-2">
        <button
          onClick={() => onAct(rec.id, "approve")}
          disabled={busy != null}
          className="rounded-lg bg-pine px-2.5 py-1 text-[11px] font-semibold text-cream hover:bg-pine-hover disabled:opacity-50"
        >
          Approve
        </button>
        <button
          onClick={() => onAct(rec.id, "dismiss")}
          disabled={busy != null}
          className="rounded-lg border border-border px-2.5 py-1 text-[11px] font-semibold text-ink-muted hover:text-ink disabled:opacity-50"
        >
          Dismiss
        </button>
      </div>
    </li>
  );
}

/**
 * Overview pricing heatmap — a calendar of the next ~60 nights coloured by the
 * open recommendation (if any) for that day. Placed on Overview (not the
 * Calendar page): the Phase 1 pattern of appending sibling sections to the
 * Overview server component keeps CalendarView untouched, and the heatmap is a
 * recommendation-centric "command centre" view rather than an availability one.
 * Clicking a day opens a per-room detail with Approve / Dismiss.
 */
export function PricingHeatmap({ data }: { data: RevenueOverview }) {
  const router = useRouter();
  const [openDate, setOpenDate] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const weeks = useMemo(() => {
    const days = data.heatmap;
    if (days.length === 0) return [];
    const out: (HeatmapDay | null)[][] = [];
    const first = days[0]!;
    const lead = (new Date(`${first.date}T00:00:00Z`).getUTCDay() + 6) % 7; // Mon=0
    let row: (HeatmapDay | null)[] = Array.from({ length: lead }, () => null);
    for (const d of days) {
      row.push(d);
      if (row.length === 7) {
        out.push(row);
        row = [];
      }
    }
    if (row.length) out.push([...row, ...Array.from({ length: 7 - row.length }, () => null)]);
    return out;
  }, [data.heatmap]);

  const selected = data.heatmap.find((d) => d.date === openDate) ?? null;

  async function act(recId: string, action: "approve" | "dismiss") {
    setBusy(recId + action);
    try {
      await apiFetch(`/api/recommendations/${recId}`, { method: "PATCH", body: JSON.stringify({ action }) });
      router.refresh();
    } catch (e) {
      alert(e instanceof Error ? e.message : "Failed");
    } finally {
      setBusy(null);
    }
  }

  return (
    <section className="mt-10 border-t border-border pt-8">
      <SectionHeading
        title="Pricing heatmap"
        hint={`Next ${data.heatmap.length} nights · Airbnb ${data.airbnbCurrency} / Booking.com ${data.bookingCurrency} priced separately · coloured by open recommendation`}
      />

      <div className="mb-3 flex flex-wrap gap-3 text-xs text-ink-muted">
        {(["raise", "hold", "review", "reduce", "insufficient"] as HeatCell[]).map((k) => (
          <span key={k} className="inline-flex items-center gap-1.5">
            <span className={cn("h-3 w-3 rounded border", CELL[k].cls)} /> {CELL[k].label}
          </span>
        ))}
      </div>

      <Surface className="overflow-x-auto p-3">
        <div className="min-w-[560px]">
          <div className="grid grid-cols-7 gap-1 pb-1 text-center text-[10px] font-semibold uppercase tracking-[0.08em] text-ink-subtle">
            {["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((d) => (
              <div key={d}>{d}</div>
            ))}
          </div>
          <div className="space-y-1">
            {weeks.map((week, wi) => (
              <div key={wi} className="grid grid-cols-7 gap-1">
                {week.map((day, di) =>
                  day ? (
                    <button
                      key={day.date}
                      onClick={() => setOpenDate(openDate === day.date ? null : day.date)}
                      title={`${day.date} — ${CELL[day.cell].label}`}
                      className={cn(
                        "flex min-h-[52px] flex-col items-start rounded-lg border p-1.5 text-left transition-colors hover:brightness-95",
                        CELL[day.cell].cls,
                        openDate === day.date && "ring-2 ring-inset ring-pine",
                      )}
                    >
                      <span className="text-[11px] font-semibold tabular-nums">{Number(day.date.slice(-2))}</span>
                      <span className="mt-auto text-[9px] uppercase tracking-wide opacity-80">{CELL[day.cell].label}</span>
                    </button>
                  ) : (
                    <div key={di} />
                  ),
                )}
              </div>
            ))}
          </div>
        </div>
      </Surface>

      {selected ? (
        <Surface className="mt-4 overflow-hidden">
          <div className="flex items-center justify-between border-b border-border px-5 py-3">
            <div className="font-display text-[15px] font-medium text-ink">
              {new Date(`${selected.date}T00:00:00`).toLocaleDateString("en-GB", {
                weekday: "long",
                day: "numeric",
                month: "long",
              })}
              <span className="ml-2 text-xs font-normal text-ink-subtle">{weekdayLabel(selected.date)}</span>
            </div>
            <button
              onClick={() => setOpenDate(null)}
              aria-label="Close"
              className="grid h-7 w-7 place-items-center rounded-lg text-ink-subtle hover:bg-surface-sunken hover:text-ink"
            >
              <X className="h-4 w-4" strokeWidth={2.25} />
            </button>
          </div>
          <ul className="divide-y divide-border">
            {selected.rooms.map((room) => (
              <li key={room.roomId} className="px-5 py-3">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-sm">
                  <span className="font-medium text-ink">{room.roomName}</span>
                  <StatusBadge tone={room.state === "OCCUPIED" ? "neutral" : room.state === "BLOCKED" ? "warning" : "healthy"} size="sm">
                    {room.state.toLowerCase()}
                  </StatusBadge>
                  {/* one price chip per channel — Airbnb (USD) and Booking.com (GEL) are separate numbers */}
                  {(["AIRBNB", "BOOKING"] as const).map((p) => {
                    const chip = room.platformPrices.find((pp) => pp.platform === p);
                    return (
                      <span
                        key={p}
                        className="inline-flex items-center gap-1 rounded-md border border-border bg-surface-sunken/60 px-1.5 py-0.5 text-xs tabular-nums text-ink-muted"
                      >
                        <span className="text-ink-subtle">{PLATFORM_LABEL[p]}</span>
                        {chip ? <span className="text-ink">{chip.label}</span> : <span className="text-ink-subtle">not set</span>}
                      </span>
                    );
                  })}
                </div>
                {room.recommendations.length > 0 ? (
                  <ul className="mt-2 space-y-2">
                    {room.recommendations.map((rec) => (
                      <RecLine key={rec.id} rec={rec} busy={busy} onAct={act} />
                    ))}
                  </ul>
                ) : null}
              </li>
            ))}
          </ul>
        </Surface>
      ) : null}
    </section>
  );
}
