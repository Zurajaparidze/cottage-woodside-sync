"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { apiFetch, Button, Card, Pill, cn } from "@/components/ui";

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

function categoryTone(occ: OccupiedBy): string {
  if (!occ.countsAsUnavailable) return "neutral"; // ambiguous imported/unknown hold
  if (occ.category === "MANUAL_BLOCK") return "MANUAL";
  return occ.source ?? "neutral"; // AIRBNB / BOOKING
}

const iso = (d: Date) => d.toISOString().slice(0, 10);
const addDays = (s: string, n: number) => {
  const d = new Date(s + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() + n);
  return iso(d);
};
const monthLabel = (y: number, m: number) =>
  new Date(Date.UTC(y, m, 1)).toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });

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
    const back = first.getUTCDay(); // 0=Sun
    return addDays(iso(first), -back);
  }, [year, month]);
  const gridDays = useMemo(() => Array.from({ length: 42 }, (_, i) => addDays(gridStart, i)), [gridStart]);

  const load = useCallback(async () => {
    setLoading(true);
    setErr(null);
    const qs = new URLSearchParams({ from: gridStart, to: addDays(gridStart, 42) });
    try {
      const d = await apiFetch<InventoryData>(`/api/inventory?${qs}`);
      setData(d);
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
    <div className="space-y-4">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-xl font-bold text-ink">Property inventory</h1>
          <p className="mt-0.5 text-sm text-ink-muted">
            Sellable rooms remaining per day, across every physical room. Click a day for the room-by-room breakdown.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button onClick={() => shift(-1)} aria-label="Previous month">
            ‹
          </Button>
          <span className="min-w-[9rem] text-center font-display text-base font-bold text-ink">
            {monthLabel(year, month)}
          </span>
          <Button onClick={() => shift(1)} aria-label="Next month">
            ›
          </Button>
        </div>
      </header>

      <div className="flex flex-wrap gap-3 text-xs text-ink-muted">
        <span className="inline-flex items-center gap-1">
          <span className="h-2.5 w-2.5 rounded-sm bg-ok" /> all rooms free
        </span>
        <span className="inline-flex items-center gap-1">
          <span className="h-2.5 w-2.5 rounded-sm bg-warn" /> partially booked
        </span>
        <span className="inline-flex items-center gap-1">
          <span className="h-2.5 w-2.5 rounded-sm bg-crit" /> sold out
        </span>
      </div>

      {err ? <p className="rounded-lg border border-crit/40 bg-crit/10 px-3 py-2 text-sm text-crit">{err}</p> : null}

      <Card className="overflow-hidden">
        <div className="grid grid-cols-7 border-b border-line bg-[color:var(--snow)] text-[11px] font-semibold uppercase tracking-wide text-ink-muted">
          {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((d) => (
            <div key={d} className="px-2 py-1.5 text-center">
              {d}
            </div>
          ))}
        </div>
        <div className="grid grid-cols-7">
          {gridDays.map((day) => {
            const inMonth = new Date(day + "T00:00:00Z").getUTCMonth() === month;
            const info = dayByDate.get(day);
            const tone = !info ? null : info.soldOut ? "crit" : info.availableCount === totalRooms ? "ok" : "warn";
            const hoverSummary = info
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
                onClick={() => setSelectedDate(day)}
                title={hoverSummary}
                className={cn(
                  "min-h-[86px] border-b border-r border-line p-1.5 text-left last:border-r-0 hover:bg-[color:var(--snow)]",
                  !inMonth && "bg-[color:var(--snow)] text-ink-muted",
                  selectedDate === day && "ring-2 ring-inset ring-pine",
                )}
              >
                <div className="mb-1 flex items-center justify-between">
                  <span className={cn("text-xs tabular", inMonth ? "text-ink" : "text-ink-muted")}>
                    {Number(day.slice(-2))}
                  </span>
                  {tone ? (
                    <span
                      className={cn(
                        "h-1.5 w-1.5 rounded-full",
                        tone === "ok" ? "bg-ok" : tone === "warn" ? "bg-warn" : "bg-crit",
                      )}
                    />
                  ) : null}
                </div>
                {info ? (
                  <div
                    className={cn(
                      "text-[11px] font-semibold tabular",
                      tone === "ok" ? "text-ok" : tone === "warn" ? "text-warn" : "text-crit",
                    )}
                  >
                    {info.soldOut ? "Sold out" : `${info.availableCount} avail`}
                  </div>
                ) : null}
              </button>
            );
          })}
        </div>
      </Card>

      {loading ? <p className="text-sm text-ink-muted">Loading…</p> : null}

      {selectedDay ? (
        <DayBreakdown day={selectedDay} totalRooms={totalRooms} onClose={() => setSelectedDate(null)} />
      ) : null}
    </div>
  );
}

function DayBreakdown({
  day,
  totalRooms,
  onClose,
}: {
  day: InventoryDay;
  totalRooms: number;
  onClose: () => void;
}) {
  const occupied = totalRooms - day.availableCount;
  return (
    <Card className="p-4">
      <div className="flex items-start justify-between">
        <div>
          <div className="font-display text-sm font-bold text-ink">{day.date}</div>
          <div className="mt-0.5 text-sm text-ink-muted">
            {day.soldOut ? "Sold out" : `Available ${day.availableCount} room${day.availableCount === 1 ? "" : "s"}`}{" "}
            <span className="tabular">
              ({occupied}/{totalRooms} occupied)
            </span>
          </div>
        </div>
        <button onClick={onClose} className="text-xs text-ink-muted hover:text-ink">
          close
        </button>
      </div>
      <div className="mt-3 divide-y divide-line">
        {day.rooms.map((r) => (
          <div key={r.roomId} className="flex items-center justify-between gap-3 py-2 text-sm">
            <span className="font-medium text-ink">{r.roomName}</span>
            {r.occupiedBy ? (
              <span className="flex items-center gap-2 text-right">
                {r.occupiedBy.listingName ? (
                  <span className="text-xs text-ink-muted">{r.occupiedBy.listingName}</span>
                ) : null}
                <Pill tone={categoryTone(r.occupiedBy)}>{CATEGORY_LABEL[r.occupiedBy.category]}</Pill>
              </span>
            ) : (
              <Pill tone="ok">free</Pill>
            )}
          </div>
        ))}
      </div>
    </Card>
  );
}
