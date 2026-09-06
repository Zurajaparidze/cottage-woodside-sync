"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { ChevronLeft, ChevronRight, X } from "lucide-react";
import { apiFetch } from "@/components/ui";
import { ChannelBadge, StatusBadge, Surface, cn } from "@/components/ds";

type OccupancyCategory = "INDIVIDUAL" | "ENTIRE_LODGE" | "POOL_SUITE" | "MANUAL_BLOCK" | "IMPORTED_BLOCK" | "UNKNOWN";

interface OccupiedBy {
  category: OccupancyCategory;
  countsAsUnavailable: boolean;
  reservationId: string | null;
  source: "AIRBNB" | "BOOKING" | "MANUAL" | null;
  listingId: string | null;
  listingName: string | null;
}
interface RoomOccupancy {
  roomId: string;
  roomName: string;
  occupiedBy: OccupiedBy | null;
}
interface InventoryDay {
  date: string;
  availableCount: number;
  soldOut: boolean;
  rooms: RoomOccupancy[];
}
interface InventoryData {
  timezone: string;
  totalRooms: number;
  from: string;
  to: string;
  days: InventoryDay[];
}

const CATEGORY_LABEL: Record<OccupancyCategory, string> = {
  INDIVIDUAL: "Individual booking",
  ENTIRE_LODGE: "Entire Lodge booking",
  POOL_SUITE: "2BR Suite allocation",
  MANUAL_BLOCK: "Manual block",
  IMPORTED_BLOCK: "Imported hold — not counted",
  UNKNOWN: "Unknown hold — not counted",
};

const iso = (d: Date) => d.toISOString().slice(0, 10);
const addDays = (s: string, n: number) => {
  const d = new Date(s + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() + n);
  return iso(d);
};
const monthLabel = (y: number, m: number) =>
  new Date(Date.UTC(y, m, 1)).toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });

type CellTone = "free" | "partial" | "soldout";
const CELL_TEXT: Record<CellTone, string> = {
  free: "text-sage",
  partial: "text-ochre",
  soldout: "text-danger",
};
const CELL_DOT: Record<CellTone, string> = {
  free: "bg-sage",
  partial: "bg-ochre",
  soldout: "bg-danger",
};

export function InventoryView() {
  const now = new Date();
  const [year, setYear] = useState(now.getUTCFullYear());
  const [month, setMonth] = useState(now.getUTCMonth());
  const [data, setData] = useState<InventoryData | null>(null);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<string | null>(null);
  const [selectedDate, setSelectedDate] = useState<string | null>(null);

  const gridStart = useMemo(() => {
    const first = new Date(Date.UTC(year, month, 1));
    return addDays(iso(first), -first.getUTCDay());
  }, [year, month]);
  const gridDays = useMemo(() => Array.from({ length: 42 }, (_, i) => addDays(gridStart, i)), [gridStart]);

  const load = useCallback(async () => {
    setLoading(true);
    setErr(null);
    const qs = new URLSearchParams({ from: gridStart, to: addDays(gridStart, 42) });
    try {
      setData(await apiFetch<InventoryData>(`/api/inventory?${qs}`));
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Failed to load inventory");
    } finally {
      setLoading(false);
    }
  }, [gridStart]);

  useEffect(() => {
    void load();
  }, [load]);

  const dayByDate = useMemo(() => {
    const map = new Map<string, InventoryDay>();
    for (const d of data?.days ?? []) map.set(d.date, d);
    return map;
  }, [data]);

  function shift(delta: number) {
    const m = month + delta;
    setYear(year + Math.floor(m / 12));
    setMonth(((m % 12) + 12) % 12);
    setSelectedDate(null);
  }

  const totalRooms = data?.totalRooms ?? 0;
  const selectedDay = selectedDate ? (dayByDate.get(selectedDate) ?? null) : null;

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-medium text-ink">Inventory</h1>
          <p className="mt-1 max-w-xl text-sm text-ink-muted">
            Sellable rooms remaining per night, across all {totalRooms || "physical"} rooms. Tap a day for the
            room-by-room breakdown.
          </p>
        </div>
        <div className="flex items-center gap-1.5">
          <button
            onClick={() => shift(-1)}
            aria-label="Previous month"
            className="grid h-9 w-9 place-items-center rounded-xl border border-border bg-card text-ink-muted transition-colors hover:text-ink"
          >
            <ChevronLeft className="h-4 w-4" strokeWidth={2.25} />
          </button>
          <span className="min-w-[9.5rem] text-center font-display text-[15px] font-medium text-ink">
            {monthLabel(year, month)}
          </span>
          <button
            onClick={() => shift(1)}
            aria-label="Next month"
            className="grid h-9 w-9 place-items-center rounded-xl border border-border bg-card text-ink-muted transition-colors hover:text-ink"
          >
            <ChevronRight className="h-4 w-4" strokeWidth={2.25} />
          </button>
        </div>
      </header>

      <div className="flex flex-wrap gap-4 text-xs text-ink-muted">
        <Legend dot="bg-sage" label="All rooms free" />
        <Legend dot="bg-ochre" label="Partially booked" />
        <Legend dot="bg-danger" label="Sold out" />
      </div>

      {err ? (
        <Surface className="border-danger/35 p-3 text-sm text-danger">{err}</Surface>
      ) : null}

      <Surface className="overflow-hidden">
        <div className="grid grid-cols-7 border-b border-border bg-surface-sunken/60 text-[11px] font-semibold uppercase tracking-[0.08em] text-ink-subtle">
          {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((d) => (
            <div key={d} className="px-2 py-2 text-center">
              {d}
            </div>
          ))}
        </div>
        <div className="grid grid-cols-7">
          {gridDays.map((day) => {
            const inMonth = new Date(day + "T00:00:00Z").getUTCMonth() === month;
            const info = dayByDate.get(day);
            const tone: CellTone | null = !info
              ? null
              : info.soldOut
                ? "soldout"
                : info.availableCount === totalRooms
                  ? "free"
                  : "partial";
            const summary = info
              ? [
                  info.soldOut ? "Sold out" : `Available ${info.availableCount} room${info.availableCount === 1 ? "" : "s"}`,
                  ...info.rooms
                    .filter((r) => r.occupiedBy)
                    .map((r) => `${r.roomName.split(" — ")[0]}: ${CATEGORY_LABEL[r.occupiedBy!.category]}`),
                ].join(" — ")
              : "";
            return (
              <button
                key={day}
                type="button"
                onClick={() => setSelectedDate(selectedDate === day ? null : day)}
                title={summary}
                className={cn(
                  "min-h-[92px] border-b border-r border-border p-2 text-left transition-colors last:border-r-0 hover:bg-surface-sunken/50",
                  !inMonth && "bg-surface-sunken/40",
                  selectedDate === day && "ring-2 ring-inset ring-pine",
                )}
              >
                <div className="mb-1 flex items-center justify-between">
                  <span className={cn("text-xs tabular-nums", inMonth ? "text-ink" : "text-ink-subtle")}>
                    {Number(day.slice(-2))}
                  </span>
                  {tone ? <span className={cn("h-1.5 w-1.5 rounded-full", CELL_DOT[tone])} /> : null}
                </div>
                {info ? (
                  <div className={cn("text-[11px] font-semibold tabular-nums", tone ? CELL_TEXT[tone] : "text-ink-muted")}>
                    {info.soldOut ? "Sold out" : `${info.availableCount} avail`}
                  </div>
                ) : null}
              </button>
            );
          })}
        </div>
      </Surface>

      {loading ? <p className="text-sm text-ink-muted">Loading…</p> : null}

      {selectedDay ? (
        <DayBreakdown day={selectedDay} totalRooms={totalRooms} onClose={() => setSelectedDate(null)} />
      ) : null}
    </div>
  );
}

function Legend({ dot, label }: { dot: string; label: string }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <span className={cn("h-2.5 w-2.5 rounded-sm", dot)} /> {label}
    </span>
  );
}

function RoomStatus({ occ }: { occ: OccupiedBy | null }) {
  if (!occ) return <StatusBadge tone="healthy">Free</StatusBadge>;
  if (!occ.countsAsUnavailable) {
    return <StatusBadge tone="roadmap">{occ.category === "UNKNOWN" ? "Unknown hold" : "Imported hold"} · not counted</StatusBadge>;
  }
  if (occ.category === "MANUAL_BLOCK") return <StatusBadge tone="neutral" dot>Manual block</StatusBadge>;
  return (
    <span className="inline-flex items-center gap-2">
      <span className="hidden text-xs text-ink-subtle sm:inline">{CATEGORY_LABEL[occ.category]}</span>
      <ChannelBadge channel={occ.source ?? "MANUAL"} />
    </span>
  );
}

function DayBreakdown({ day, totalRooms, onClose }: { day: InventoryDay; totalRooms: number; onClose: () => void }) {
  const occupied = totalRooms - day.availableCount;
  const dateLabel = new Date(`${day.date}T00:00:00`).toLocaleDateString("en-GB", {
    weekday: "long",
    day: "numeric",
    month: "long",
  });
  return (
    <Surface className="overflow-hidden">
      <div className="flex items-start justify-between gap-3 border-b border-border px-5 py-3.5">
        <div>
          <div className="font-display text-[17px] font-medium text-ink">{dateLabel}</div>
          <div className="mt-0.5 text-sm text-ink-muted tabular-nums">
            {day.soldOut ? "Sold out" : `Available ${day.availableCount} room${day.availableCount === 1 ? "" : "s"}`} ·{" "}
            {occupied}/{totalRooms} occupied
          </div>
        </div>
        <button
          onClick={onClose}
          aria-label="Close"
          className="grid h-7 w-7 place-items-center rounded-lg text-ink-subtle transition-colors hover:bg-surface-sunken hover:text-ink"
        >
          <X className="h-4 w-4" strokeWidth={2.25} />
        </button>
      </div>
      <ul className="divide-y divide-border">
        {day.rooms.map((r) => (
          <li key={r.roomId} className="flex items-center justify-between gap-3 px-5 py-2.5 text-sm">
            <span className="font-medium text-ink">{r.roomName}</span>
            <span className="flex items-center gap-2 text-right">
              {r.occupiedBy?.listingName ? (
                <span className="hidden text-xs text-ink-subtle md:inline">{r.occupiedBy.listingName}</span>
              ) : null}
              <RoomStatus occ={r.occupiedBy} />
            </span>
          </li>
        ))}
      </ul>
    </Surface>
  );
}
