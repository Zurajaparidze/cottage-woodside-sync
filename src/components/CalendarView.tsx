"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { apiFetch, Button, Card, Pill, cn } from "@/components/ui";

interface CalEvent {
  id: string;
  roomId: string;
  roomName: string;
  source: "AIRBNB" | "BOOKING" | "MANUAL";
  listingName: string | null;
  platform: string | null;
  allocationMode: string | null;
  sourceEventGroupId: string;
  pooledAllocationId: string | null;
  allocationStatus: string;
  externalUid: string;
  startDate: string;
  endDate: string;
  status: string;
  summary: string | null;
  icalCreatedAt: string | null;
  icalLastModifiedAt: string | null;
  firstSeenAt: string;
  lastSeenAt: string;
}
interface CalData {
  from: string;
  to: string;
  rooms: { id: string; name: string; slug: string; sortOrder: number }[];
  events: CalEvent[];
}

type OccupancyCategory = "INDIVIDUAL" | "ENTIRE_LODGE" | "POOL_SUITE" | "MANUAL_BLOCK" | "IMPORTED_BLOCK" | "UNKNOWN";
interface RoomOccupancy {
  roomId: string;
  roomName: string;
  occupiedBy: {
    category: OccupancyCategory;
    countsAsUnavailable: boolean;
    reservationId: string | null;
    source: "AIRBNB" | "BOOKING" | "MANUAL" | null;
    listingId: string | null;
    listingName: string | null;
  } | null;
}
interface InventoryDay {
  date: string;
  availableCount: number;
  soldOut: boolean;
  rooms: RoomOccupancy[];
}
interface InventoryData {
  totalRooms: number;
  days: InventoryDay[];
}

const iso = (d: Date) => d.toISOString().slice(0, 10);
const addDays = (s: string, n: number) => {
  const d = new Date(s + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() + n);
  return iso(d);
};
const monthLabel = (y: number, m: number) =>
  new Date(Date.UTC(y, m, 1)).toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });

const sourceTone = (s: string) => (s === "AIRBNB" ? "AIRBNB" : s === "BOOKING" ? "BOOKING" : "MANUAL");
const platformShort = (s: string | null) => (s === "AIRBNB" ? "Airbnb" : s === "BOOKING" ? "Booking" : "manual");

/** "Room 1 — Forest View & Fireplace" -> "R1"; falls back to the first word. */
function shortRoom(name: string): string {
  const m = name.match(/Room\s*(\d+)/i);
  return m ? `R${m[1]}` : name.split(" ")[0]!;
}

/** One room's consolidated status label for a day, from the priority-resolved canonical row. */
function statusLabel(occ: RoomOccupancy["occupiedBy"]): string {
  if (!occ) return "free";
  switch (occ.category) {
    case "INDIVIDUAL":
      return `Reserved (${platformShort(occ.source)})`;
    case "ENTIRE_LODGE":
      return `Reserved · Lodge (${platformShort(occ.source)})`;
    case "POOL_SUITE":
      return `Reserved · 2BR Suite (${platformShort(occ.source)})`;
    case "MANUAL_BLOCK":
      return "Blocked (manual)";
    case "IMPORTED_BLOCK":
      return "Hold (imported)";
    case "UNKNOWN":
      return "Hold (unknown)";
  }
}

export function CalendarView() {
  const now = new Date();
  const [year, setYear] = useState(now.getUTCFullYear());
  const [month, setMonth] = useState(now.getUTCMonth());
  const [data, setData] = useState<CalData | null>(null);
  const [inventory, setInventory] = useState<InventoryData | null>(null);
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState<CalEvent | null>(null);

  const gridStart = useMemo(() => {
    const first = new Date(Date.UTC(year, month, 1));
    const back = first.getUTCDay(); // 0=Sun
    return addDays(iso(first), -back);
  }, [year, month]);
  const gridDays = useMemo(() => Array.from({ length: 42 }, (_, i) => addDays(gridStart, i)), [gridStart]);

  const load = useCallback(async () => {
    setLoading(true);
    const qs = new URLSearchParams({ from: gridStart, to: addDays(gridStart, 42) });
    try {
      const [cal, inv] = await Promise.all([
        apiFetch<CalData>(`/api/calendar?${qs}`),
        apiFetch<InventoryData>(`/api/inventory?${qs}`),
      ]);
      setData(cal);
      setInventory(inv);
    } finally {
      setLoading(false);
    }
  }, [gridStart]);

  useEffect(() => {
    void load();
  }, [load]);

  const eventsById = useMemo(() => new Map((data?.events ?? []).map((e) => [e.id, e])), [data]);
  const inventoryByDay = useMemo(() => {
    const map = new Map<string, InventoryDay>();
    for (const d of inventory?.days ?? []) map.set(d.date, d);
    return map;
  }, [inventory]);
  const totalRooms = inventory?.totalRooms ?? data?.rooms.length ?? 5;

  const groupSpread = useMemo(() => {
    const map = new Map<string, Set<string>>();
    for (const ev of data?.events ?? []) {
      (map.get(ev.sourceEventGroupId) ?? map.set(ev.sourceEventGroupId, new Set()).get(ev.sourceEventGroupId)!).add(ev.roomName);
    }
    return map;
  }, [data]);

  function shift(delta: number) {
    const m = month + delta;
    setYear(year + Math.floor(m / 12));
    setMonth(((m % 12) + 12) % 12);
    setSelected(null);
  }

  return (
    <div className="space-y-4">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-xl font-bold text-ink">Calendar</h1>
          <p className="mt-0.5 text-sm text-ink-muted">
            Every physical room&apos;s status per day, plus sellable rooms remaining.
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

      <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-ink-muted">
        <span className="inline-flex items-center gap-1">
          <span className="h-2.5 w-2.5 rounded-sm bg-airbnb" /> Airbnb reservation
        </span>
        <span className="inline-flex items-center gap-1">
          <span className="h-2.5 w-2.5 rounded-sm bg-booking" /> Booking.com reservation
        </span>
        <span className="inline-flex items-center gap-1">
          <span className="h-2.5 w-2.5 rounded-sm bg-manual" /> manual block
        </span>
        <span className="inline-flex items-center gap-1">
          <span className="h-1.5 w-1.5 rounded-full bg-line" /> imported hold — shown, but not counted against availability
        </span>
        <span className="ml-auto inline-flex items-center gap-3">
          <span className="inline-flex items-center gap-1">
            <span className="h-2.5 w-2.5 rounded-sm bg-ok" /> all free
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="h-2.5 w-2.5 rounded-sm bg-warn" /> partial
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="h-2.5 w-2.5 rounded-sm bg-crit" /> sold out
          </span>
        </span>
      </div>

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
            const inv = inventoryByDay.get(day);
            const tone = !inv ? null : inv.soldOut ? "crit" : inv.availableCount === totalRooms ? "ok" : "warn";
            return (
              <div
                key={day}
                className={cn(
                  "min-h-[124px] border-b border-r border-line p-1.5 last:border-r-0",
                  !inMonth && "bg-[color:var(--snow)]",
                )}
              >
                <div className="mb-0.5 flex items-center justify-between">
                  <span className={cn("text-xs tabular", inMonth ? "text-ink" : "text-ink-muted")}>
                    {Number(day.slice(-2))}
                  </span>
                  {inv ? (
                    <span
                      className={cn(
                        "text-[10px] font-semibold tabular",
                        tone === "ok" ? "text-ok" : tone === "warn" ? "text-warn" : "text-crit",
                      )}
                    >
                      {inv.soldOut ? "Sold out" : `${inv.availableCount} avail`}
                    </span>
                  ) : null}
                </div>
                <div className="space-y-px">
                  {(inv?.rooms ?? []).map((room) => {
                    const occ = room.occupiedBy;
                    const ev = occ?.reservationId ? eventsById.get(occ.reservationId) : undefined;
                    const isReserved =
                      occ?.category === "INDIVIDUAL" || occ?.category === "ENTIRE_LODGE" || occ?.category === "POOL_SUITE";
                    const soft = occ?.category === "IMPORTED_BLOCK" || occ?.category === "UNKNOWN";
                    const body = (
                      <>
                        <span className={cn("font-semibold", occ ? "" : "text-ink-muted")}>{shortRoom(room.roomName)}</span>{" "}
                        {statusLabel(occ)}
                      </>
                    );
                    const base = "block w-full truncate rounded-sm px-1 py-px text-left text-[9px] leading-[13px]";
                    if (!occ) {
                      return (
                        <div key={room.roomId} className={cn(base, "text-ink-muted")}>
                          {body}
                        </div>
                      );
                    }
                    const filled = isReserved
                      ? occ.source === "AIRBNB"
                        ? "bg-airbnb text-white"
                        : occ.source === "BOOKING"
                          ? "bg-booking text-white"
                          : "bg-manual text-white"
                      : occ.category === "MANUAL_BLOCK"
                        ? "bg-manual text-white"
                        : "text-ink-muted";
                    return ev ? (
                      <button
                        key={room.roomId}
                        onClick={() => setSelected(ev)}
                        className={cn(base, "font-medium", filled)}
                        title={`${room.roomName} · ${occ.listingName ?? occ.source ?? occ.category}`}
                      >
                        {soft ? <span className="mr-0.5 inline-block h-1 w-1 rounded-full bg-line align-middle" /> : null}
                        {body}
                      </button>
                    ) : (
                      <div key={room.roomId} className={cn(base, filled)}>
                        {soft ? <span className="mr-0.5 inline-block h-1 w-1 rounded-full bg-line align-middle" /> : null}
                        {body}
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      </Card>

      {loading ? <p className="text-sm text-ink-muted">Loading…</p> : null}

      {selected ? (
        <EventDetail
          ev={selected}
          spread={[...(groupSpread.get(selected.sourceEventGroupId) ?? [])]}
          onClose={() => setSelected(null)}
          onChanged={() => {
            setSelected(null);
            void load();
          }}
          candidateRooms={data?.rooms ?? []}
        />
      ) : null}
    </div>
  );
}

function EventDetail({
  ev,
  spread,
  onClose,
  onChanged,
  candidateRooms,
}: {
  ev: CalEvent;
  spread: string[];
  onClose: () => void;
  onChanged: () => void;
  candidateRooms: { id: string; name: string }[];
}) {
  const [pending, setPending] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [picked, setPicked] = useState<string[]>([]);

  async function reassign() {
    if (!ev.pooledAllocationId) return;
    setPending(true);
    setErr(null);
    try {
      await apiFetch(`/api/pooled-allocations/${ev.pooledAllocationId}/assign`, {
        method: "POST",
        body: JSON.stringify({ roomIds: picked }),
      });
      onChanged();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Failed");
      setPending(false);
    }
  }

  return (
    <Card className="p-4">
      <div className="flex items-start justify-between">
        <div className="font-display text-sm font-bold text-ink">{ev.summary || ev.listingName || ev.source}</div>
        <button onClick={onClose} className="text-xs text-ink-muted hover:text-ink">
          close
        </button>
      </div>
      <dl className="mt-3 grid grid-cols-[8rem_1fr] gap-y-1 text-sm">
        <dt className="text-ink-muted">Source</dt>
        <dd>
          <Pill tone={sourceTone(ev.source)}>{ev.source}</Pill> {ev.listingName ?? ""}
        </dd>
        <dt className="text-ink-muted">Room</dt>
        <dd>{ev.roomName}</dd>
        <dt className="text-ink-muted">Dates</dt>
        <dd className="tabular">
          {ev.startDate} → {ev.endDate} <span className="text-ink-muted">(checkout day free)</span>
        </dd>
        <dt className="text-ink-muted">Status</dt>
        <dd>{ev.status}{ev.allocationStatus !== "NOT_APPLICABLE" ? ` · alloc ${ev.allocationStatus.toLowerCase()}` : ""}</dd>
        <dt className="text-ink-muted">UID</dt>
        <dd className="break-all font-mono text-xs">{ev.externalUid}</dd>
        <dt className="text-ink-muted">iCal modified</dt>
        <dd className="text-xs">{ev.icalLastModifiedAt ?? "—"}</dd>
        <dt className="text-ink-muted">First seen</dt>
        <dd className="text-xs">{new Date(ev.firstSeenAt).toLocaleString()}</dd>
        <dt className="text-ink-muted">Last seen</dt>
        <dd className="text-xs">{new Date(ev.lastSeenAt).toLocaleString()}</dd>
      </dl>
      <p className="mt-3 text-xs text-ink-muted">
        Neither Airbnb nor Booking.com include the guest&apos;s name in their calendar export — this is all either
        platform exposes.
      </p>

      {spread.length > 1 ? (
        <p className="mt-3 rounded-lg bg-[color:var(--snow)] px-3 py-2 text-xs text-ink">
          This booking blocks {spread.length} rooms: <b>{spread.join(", ")}</b>
        </p>
      ) : null}

      {ev.pooledAllocationId ? (
        <div className="mt-3 rounded-lg border border-line p-3">
          <div className="text-xs font-semibold uppercase tracking-wide text-ink-muted">Reassign suite rooms</div>
          <p className="mt-1 text-xs text-ink-muted">
            Pick the exact rooms this 2-Bedroom Suite booking occupies. Confirming locks the assignment.
          </p>
          <div className="mt-2 flex flex-wrap gap-2">
            {candidateRooms.map((r) => {
              const on = picked.includes(r.id);
              return (
                <button
                  key={r.id}
                  onClick={() => setPicked(on ? picked.filter((x) => x !== r.id) : [...picked, r.id])}
                  className={cn(
                    "rounded-lg border px-2 py-1 text-xs",
                    on ? "border-pine bg-pine/10 text-pine" : "border-line text-ink-muted hover:border-ink-muted",
                  )}
                >
                  {r.name.split(" — ")[0]}
                </button>
              );
            })}
          </div>
          {err ? <p className="mt-2 text-xs text-crit">{err}</p> : null}
          <Button
            variant="primary"
            className="mt-2"
            loading={pending}
            disabled={picked.length === 0}
            onClick={reassign}
          >
            Confirm rooms
          </Button>
        </div>
      ) : null}
    </Card>
  );
}
