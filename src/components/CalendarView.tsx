"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { apiFetch, Button, Card, Pill, cn, inputCls } from "@/components/ui";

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
interface CalBlock {
  roomId: string;
  date: string;
  reason: string;
  primaryReservationId: string | null;
  contributingCount: number;
}
interface CalData {
  from: string;
  to: string;
  rooms: { id: string; name: string; slug: string; sortOrder: number }[];
  events: CalEvent[];
  blocks: CalBlock[];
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

export function CalendarView() {
  const now = new Date();
  const [year, setYear] = useState(now.getUTCFullYear());
  const [month, setMonth] = useState(now.getUTCMonth());
  const [roomId, setRoomId] = useState<string>("");
  const [data, setData] = useState<CalData | null>(null);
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
    if (roomId) qs.set("roomId", roomId);
    try {
      const d = await apiFetch<CalData>(`/api/calendar?${qs}`);
      setData(d);
      if (!roomId && d.rooms[0]) setRoomId(d.rooms[0].id);
    } finally {
      setLoading(false);
    }
  }, [gridStart, roomId]);

  useEffect(() => {
    void load();
  }, [load]);

  const activeRoom = roomId || data?.rooms[0]?.id || "";
  const eventsByDay = useMemo(() => {
    const map = new Map<string, CalEvent[]>();
    for (const ev of data?.events ?? []) {
      if (activeRoom && ev.roomId !== activeRoom) continue;
      for (let d = ev.startDate; d < ev.endDate; d = addDays(d, 1)) {
        (map.get(d) ?? map.set(d, []).get(d)!).push(ev);
      }
    }
    return map;
  }, [data, activeRoom]);
  const blockByDay = useMemo(() => {
    const map = new Map<string, CalBlock>();
    for (const b of data?.blocks ?? []) if (!activeRoom || b.roomId === activeRoom) map.set(b.date, b);
    return map;
  }, [data, activeRoom]);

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
        <select
          className={cn(inputCls, "max-w-[16rem]")}
          value={activeRoom}
          onChange={(e) => {
            setRoomId(e.target.value);
            setSelected(null);
          }}
        >
          {(data?.rooms ?? []).map((r) => (
            <option key={r.id} value={r.id}>
              {r.name}
            </option>
          ))}
        </select>
      </header>

      <div className="flex flex-wrap gap-3 text-xs text-ink-muted">
        <span className="inline-flex items-center gap-1">
          <span className="h-2.5 w-2.5 rounded-sm bg-airbnb" /> Airbnb
        </span>
        <span className="inline-flex items-center gap-1">
          <span className="h-2.5 w-2.5 rounded-sm bg-booking" /> Booking.com
        </span>
        <span className="inline-flex items-center gap-1">
          <span className="h-2.5 w-2.5 rounded-sm bg-manual" /> Manual
        </span>
        <span className="inline-flex items-center gap-1">
          <span className="h-2.5 w-2.5 rounded-sm bg-line" /> blocked (no event)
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
            const evs = eventsByDay.get(day) ?? [];
            const blk = blockByDay.get(day);
            return (
              <div
                key={day}
                className={cn(
                  "min-h-[86px] border-b border-r border-line p-1.5 last:border-r-0",
                  !inMonth && "bg-[color:var(--snow)] text-ink-muted",
                )}
              >
                <div className="mb-1 flex items-center justify-between">
                  <span className={cn("text-xs tabular", inMonth ? "text-ink" : "text-ink-muted")}>
                    {Number(day.slice(-2))}
                  </span>
                  {blk && evs.length === 0 ? (
                    <span className="h-1.5 w-1.5 rounded-full bg-line" title={`blocked · ${blk.reason}`} />
                  ) : null}
                </div>
                <div className="space-y-0.5">
                  {evs.slice(0, 3).map((ev) => (
                    <button
                      key={ev.id + day}
                      onClick={() => setSelected(ev)}
                      className={cn(
                        "block w-full truncate rounded px-1 py-0.5 text-left text-[10px] font-medium text-white",
                        ev.source === "AIRBNB" ? "bg-airbnb" : ev.source === "BOOKING" ? "bg-booking" : "bg-manual",
                      )}
                      title={`${ev.listingName ?? ev.source} · ${ev.startDate}→${ev.endDate}`}
                    >
                      {ev.summary || ev.listingName || ev.source}
                    </button>
                  ))}
                  {evs.length > 3 ? <span className="text-[10px] text-ink-muted">+{evs.length - 3} more</span> : null}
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
