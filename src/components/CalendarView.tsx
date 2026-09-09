"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, Lock, X } from "lucide-react";
import { apiFetch } from "@/components/ui";
import { ChannelBadge, StatusBadge, Surface, cn } from "@/components/ds";

const inputCls =
  "w-full rounded-xl border border-border bg-card px-3 py-2 text-sm text-ink outline-none transition-colors focus:border-pine";
const btnPine =
  "inline-flex items-center justify-center gap-1.5 rounded-xl bg-pine px-3.5 py-2 text-xs font-semibold text-cream transition-colors hover:bg-pine-hover disabled:opacity-50";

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
const weekday = (d: string) => new Date(d + "T00:00:00Z").toLocaleDateString("en-US", { weekday: "short", timeZone: "UTC" });

const platformShort = (s: string | null) => (s === "AIRBNB" ? "Airbnb" : s === "BOOKING" ? "Booking" : "manual");

function shortRoom(name: string): string {
  const m = name.match(/Room\s*(\d+)/i);
  return m ? `R${m[1]}` : name.split(" ")[0]!;
}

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

type CellTone = "free" | "partial" | "soldout";
const cellText: Record<CellTone, string> = { free: "text-sage", partial: "text-ochre", soldout: "text-danger" };
const toneOf = (inv: InventoryDay | undefined, total: number): CellTone | null =>
  !inv ? null : inv.soldOut ? "soldout" : inv.availableCount === total ? "free" : "partial";

/* ─────────────────────────── room row ─────────────────────────── */

function RoomRow({
  room,
  ev,
  onOpen,
  dense = false,
}: {
  room: RoomOccupancy;
  ev?: CalEvent;
  onOpen: (ev: CalEvent) => void;
  dense?: boolean;
}) {
  const occ = room.occupiedBy;
  const reserved =
    occ?.category === "INDIVIDUAL" || occ?.category === "ENTIRE_LODGE" || occ?.category === "POOL_SUITE";
  const manual = occ?.category === "MANUAL_BLOCK";
  const soft = !!occ && !occ.countsAsUnavailable;

  const fill = reserved
    ? occ!.source === "AIRBNB"
      ? "bg-channel-airbnb/12"
      : occ!.source === "BOOKING"
        ? "bg-channel-booking/12"
        : "bg-channel-manual/12"
    : manual
      ? "bg-channel-manual/14"
      : "";
  const dot = reserved
    ? occ!.source === "AIRBNB"
      ? "bg-channel-airbnb"
      : occ!.source === "BOOKING"
        ? "bg-channel-booking"
        : "bg-channel-manual"
    : manual
      ? "bg-channel-manual"
      : soft
        ? "border border-ink-subtle bg-transparent"
        : "bg-border";

  const cls = cn(
    "flex w-full items-center gap-1.5 truncate rounded text-left",
    dense ? "px-1 py-px text-[9px] leading-[13px]" : "px-2 py-1.5 text-xs",
    fill,
    occ ? "text-ink" : "text-ink-subtle",
    soft && "text-ink-subtle",
  );
  const body = (
    <>
      <span className={cn("h-1.5 w-1.5 shrink-0 rounded-full", dot)} />
      <span className="font-semibold">{shortRoom(room.roomName)}</span>
      <span className="truncate">{statusLabel(occ)}</span>
    </>
  );
  return ev ? (
    <button
      onClick={() => onOpen(ev)}
      className={cn(cls, "transition-colors hover:brightness-95")}
      title={`${room.roomName} · ${occ?.listingName ?? occ?.source ?? "free"}`}
    >
      {body}
    </button>
  ) : (
    <div className={cls}>{body}</div>
  );
}

/* ─────────────────────────── day content (shared) ─────────────────────────── */

function DayRooms({
  inv,
  eventsById,
  onOpen,
  dense = false,
}: {
  inv: InventoryDay | undefined;
  eventsById: Map<string, CalEvent>;
  onOpen: (ev: CalEvent) => void;
  dense?: boolean;
}) {
  return (
    <div className={dense ? "space-y-px" : "space-y-1"}>
      {(inv?.rooms ?? []).map((room) => (
        <RoomRow
          key={room.roomId}
          room={room}
          ev={room.occupiedBy?.reservationId ? eventsById.get(room.occupiedBy.reservationId) : undefined}
          onOpen={onOpen}
          dense={dense}
        />
      ))}
    </div>
  );
}

/* ─────────────────────────── main ─────────────────────────── */

export function CalendarView() {
  const now = new Date();
  const [year, setYear] = useState(now.getUTCFullYear());
  const [month, setMonth] = useState(now.getUTCMonth());
  const [data, setData] = useState<CalData | null>(null);
  const [inventory, setInventory] = useState<InventoryData | null>(null);
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState<CalEvent | null>(null);
  const [blocking, setBlocking] = useState(false);
  const [blockFrom, setBlockFrom] = useState<string | null>(null);
  const [mobileDay, setMobileDay] = useState<string>(iso(now));
  const stripRef = useRef<HTMLDivElement>(null);

  const gridStart = useMemo(() => {
    const first = new Date(Date.UTC(year, month, 1));
    return addDays(iso(first), -first.getUTCDay());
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
      (map.get(ev.sourceEventGroupId) ?? map.set(ev.sourceEventGroupId, new Set()).get(ev.sourceEventGroupId)!).add(
        ev.roomName,
      );
    }
    return map;
  }, [data]);

  function shift(delta: number) {
    const m = month + delta;
    setYear(year + Math.floor(m / 12));
    setMonth(((m % 12) + 12) % 12);
    setSelected(null);
  }
  // keep the mobile-selected day inside the visible grid when the month changes
  useEffect(() => {
    if (mobileDay < gridStart || mobileDay >= addDays(gridStart, 42)) setMobileDay(gridDays[7]!);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gridStart]);

  const mobileInv = inventoryByDay.get(mobileDay);

  useEffect(() => {
    stripRef.current
      ?.querySelector<HTMLElement>(`[data-day="${mobileDay}"]`)
      ?.scrollIntoView({ inline: "center", block: "nearest" });
  }, [mobileDay]);

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-medium text-ink">Calendar</h1>
          <p className="mt-1 text-sm text-ink-muted">
            Every physical room&apos;s status per night, plus sellable rooms remaining.
          </p>
        </div>
        <div className="flex items-center gap-1.5">
          <button
            onClick={() => {
              setBlockFrom(null);
              setBlocking(true);
            }}
            className="mr-1 inline-flex items-center gap-1.5 rounded-xl border border-border bg-card px-3 py-2 text-xs font-semibold text-ink-muted transition-colors hover:text-ink"
          >
            <Lock className="h-3.5 w-3.5" strokeWidth={2.25} /> Block a room
          </button>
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

      <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-ink-muted">
        <Legend swatch="bg-channel-airbnb" label="Airbnb reservation" />
        <Legend swatch="bg-channel-booking" label="Booking.com reservation" />
        <Legend swatch="bg-channel-manual" label="Manual block" />
        <span className="inline-flex items-center gap-1.5">
          <span className="h-1.5 w-1.5 rounded-full border border-ink-subtle" /> Imported hold — shown, not counted
        </span>
      </div>

      {/* ── Desktop: month grid ── */}
      <Surface className="hidden overflow-hidden lg:block">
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
            const inv = inventoryByDay.get(day);
            const tone = toneOf(inv, totalRooms);
            return (
              <div
                key={day}
                className={cn(
                  "min-h-[128px] border-b border-r border-border p-1.5 last:border-r-0",
                  !inMonth && "bg-surface-sunken/40",
                )}
              >
                <div className="mb-1 flex items-center justify-between px-0.5">
                  <span className={cn("text-xs tabular-nums", inMonth ? "text-ink" : "text-ink-subtle")}>
                    {Number(day.slice(-2))}
                  </span>
                  {inv ? (
                    <span className={cn("text-[10px] font-semibold tabular-nums", tone ? cellText[tone] : "text-ink-muted")}>
                      {inv.soldOut ? "Sold out" : `${inv.availableCount} avail`}
                    </span>
                  ) : null}
                </div>
                <DayRooms inv={inv} eventsById={eventsById} onOpen={setSelected} dense />
              </div>
            );
          })}
        </div>
      </Surface>

      {/* ── Mobile: horizontal date strip + selected day ── */}
      <div className="lg:hidden">
        <div
          ref={stripRef}
          className="-mx-4 flex snap-x gap-2 overflow-x-auto px-4 pb-2 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        >
          {gridDays.map((day) => {
            const inv = inventoryByDay.get(day);
            const tone = toneOf(inv, totalRooms);
            const active = day === mobileDay;
            return (
              <button
                key={day}
                data-day={day}
                onClick={() => setMobileDay(day)}
                className={cn(
                  "flex min-w-[58px] shrink-0 snap-start flex-col items-center gap-0.5 rounded-xl border px-2 py-2 transition-colors",
                  active ? "border-pine bg-pine text-cream" : "border-border bg-card text-ink",
                )}
              >
                <span className={cn("text-[10px] uppercase", active ? "text-cream-muted" : "text-ink-subtle")}>
                  {weekday(day)}
                </span>
                <span className="font-display text-base font-medium tabular-nums">{Number(day.slice(-2))}</span>
                <span
                  className={cn(
                    "text-[10px] font-semibold tabular-nums",
                    active ? "text-cream" : tone ? cellText[tone] : "text-ink-subtle",
                  )}
                >
                  {inv ? (inv.soldOut ? "0" : inv.availableCount) : "·"}
                </span>
              </button>
            );
          })}
        </div>

        <Surface className="mt-3 overflow-hidden">
          <div className="flex items-center justify-between border-b border-border px-4 py-3">
            <div className="font-display text-[15px] font-medium text-ink">
              {new Date(`${mobileDay}T00:00:00`).toLocaleDateString("en-GB", {
                weekday: "long",
                day: "numeric",
                month: "long",
              })}
            </div>
            <div className="flex items-center gap-2">
              {mobileInv ? (
                <StatusBadge tone={mobileInv.soldOut ? "critical" : mobileInv.availableCount === totalRooms ? "healthy" : "highlight"} size="sm">
                  {mobileInv.soldOut ? "Sold out" : `${mobileInv.availableCount} / ${totalRooms} free`}
                </StatusBadge>
              ) : null}
              <button
                onClick={() => {
                  setBlockFrom(mobileDay);
                  setBlocking(true);
                }}
                className="inline-flex items-center gap-1 rounded-lg border border-border px-2 py-1 text-[11px] font-semibold text-ink-muted transition-colors hover:text-ink"
              >
                <Lock className="h-3 w-3" strokeWidth={2.5} /> Block
              </button>
            </div>
          </div>
          <div className="p-3">
            <DayRooms inv={mobileInv} eventsById={eventsById} onOpen={setSelected} />
          </div>
        </Surface>
      </div>

      {loading ? <p className="text-sm text-ink-muted">Loading…</p> : null}

      {blocking ? (
        <BlockRoomForm
          rooms={data?.rooms ?? []}
          defaultFrom={blockFrom ?? undefined}
          onClose={() => setBlocking(false)}
          onDone={() => {
            setBlocking(false);
            void load();
          }}
        />
      ) : null}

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

/* ─────────────────────────── block a room (bottom sheet on mobile) ─────────────────────────── */

function BlockRoomForm({
  rooms,
  defaultFrom,
  onClose,
  onDone,
}: {
  rooms: { id: string; name: string }[];
  defaultFrom?: string;
  onClose: () => void;
  onDone: () => void;
}) {
  const [roomId, setRoomId] = useState(rooms[0]?.id ?? "");
  const [from, setFrom] = useState(defaultFrom ?? "");
  const [to, setTo] = useState(defaultFrom ? addDays(defaultFrom, 1) : "");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function submit() {
    if (!roomId) return setErr("Pick a room to block.");
    if (!from || !to) return setErr("Pick both a From and a To date.");
    if (to <= from) {
      return setErr("The To date must be after From — To is the first night the room is free again (checkout day).");
    }
    setBusy(true);
    setErr(null);
    try {
      await apiFetch(`/api/rooms/${roomId}/block`, {
        method: "POST",
        body: JSON.stringify({ startDate: from, endDate: to, reason: reason.trim() || undefined }),
      });
      onDone();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not create the block — nothing was saved. Try again.");
      setBusy(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-end bg-charcoal/40 lg:static lg:z-auto lg:mt-4 lg:block lg:bg-transparent"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <Surface className="max-h-[85vh] w-full overflow-y-auto rounded-b-none rounded-t-3xl lg:max-h-none lg:max-w-md lg:rounded-2xl">
        <div className="flex items-start justify-between gap-3 border-b border-border px-5 py-3.5">
          <div className="font-display text-[17px] font-medium text-ink">Block a room</div>
          <button
            onClick={onClose}
            aria-label="Close"
            className="grid h-7 w-7 shrink-0 place-items-center rounded-lg text-ink-subtle transition-colors hover:bg-surface-sunken hover:text-ink"
          >
            <X className="h-4 w-4" strokeWidth={2.25} />
          </button>
        </div>
        <div className="space-y-3 p-5">
          <p className="text-xs text-ink-muted">
            Marks a room unavailable for a walk-in / phone booking taken outside Airbnb or Booking.com. It shows as a{" "}
            <b>Manual block</b> everywhere and, while outbound sync is on, closes those nights on the channel calendars.
          </p>

          <label className="block">
            <span className="mb-1 block text-xs font-medium text-ink-subtle">Room</span>
            <select className={inputCls} value={roomId} onChange={(e) => setRoomId(e.target.value)}>
              {rooms.length === 0 ? <option value="">No rooms</option> : null}
              {rooms.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name.split(" — ")[0]}
                </option>
              ))}
            </select>
          </label>

          <div className="grid grid-cols-2 gap-3">
            <label className="block">
              <span className="mb-1 block text-xs font-medium text-ink-subtle">From (first blocked night)</span>
              <input type="date" className={inputCls} value={from} onChange={(e) => setFrom(e.target.value)} />
            </label>
            <label className="block">
              <span className="mb-1 block text-xs font-medium text-ink-subtle">To (first free night — checkout day)</span>
              <input type="date" className={inputCls} value={to} onChange={(e) => setTo(e.target.value)} />
            </label>
          </div>
          <p className="text-[11px] text-ink-subtle">
            Same as reservations elsewhere: a Fri→Sun stay is From <b>Fri</b>, To <b>Sun</b> (Sun is free again).
          </p>

          <label className="block">
            <span className="mb-1 block text-xs font-medium text-ink-subtle">Reason (optional)</span>
            <input
              className={inputCls}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="e.g. phone booking — Ana K."
              maxLength={200}
            />
          </label>

          {err ? (
            <p role="alert" className="rounded-lg border border-danger/40 bg-danger/10 px-2.5 py-1.5 text-xs font-medium text-danger">
              {err}
            </p>
          ) : null}

          <div className="flex justify-end gap-2 pt-1">
            <button
              onClick={onClose}
              className="rounded-xl border border-border px-3.5 py-2 text-xs font-semibold text-ink-muted transition-colors hover:text-ink"
            >
              Cancel
            </button>
            <button onClick={submit} disabled={busy} className={btnPine}>
              <Lock className="h-3.5 w-3.5" strokeWidth={2.5} /> Block room
            </button>
          </div>
        </div>
      </Surface>
    </div>
  );
}

function Legend({ swatch, label }: { swatch: string; label: string }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <span className={cn("h-2.5 w-2.5 rounded-sm", swatch)} /> {label}
    </span>
  );
}

/* ─────────────────────────── event detail (bottom sheet on mobile) ─────────────────────────── */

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

  async function unblock() {
    setPending(true);
    setErr(null);
    try {
      await apiFetch(`/api/rooms/${ev.roomId}/unblock`, {
        method: "POST",
        body: JSON.stringify({ reservationId: ev.id }),
      });
      onChanged();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not remove the block — nothing changed. Try again.");
      setPending(false);
    }
  }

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
    <div
      className="fixed inset-0 z-50 flex items-end bg-charcoal/40 lg:static lg:z-auto lg:mt-4 lg:block lg:bg-transparent"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <Surface className="max-h-[85vh] w-full overflow-y-auto rounded-b-none rounded-t-3xl lg:max-h-none lg:rounded-2xl">
        <div className="flex items-start justify-between gap-3 border-b border-border px-5 py-3.5">
          <div className="font-display text-[17px] font-medium text-ink">
            {ev.summary || ev.listingName || ev.source}
          </div>
          <button
            onClick={onClose}
            aria-label="Close"
            className="grid h-7 w-7 shrink-0 place-items-center rounded-lg text-ink-subtle transition-colors hover:bg-surface-sunken hover:text-ink"
          >
            <X className="h-4 w-4" strokeWidth={2.25} />
          </button>
        </div>
        <div className="p-5">
          <dl className="grid grid-cols-[7rem_1fr] gap-y-2 text-sm">
            <dt className="text-ink-subtle">Source</dt>
            <dd className="flex flex-wrap items-center gap-2">
              <ChannelBadge channel={ev.source} />
              {ev.listingName ? <span className="text-ink-muted">{ev.listingName}</span> : null}
            </dd>
            <dt className="text-ink-subtle">Room</dt>
            <dd className="text-ink">{ev.roomName}</dd>
            <dt className="text-ink-subtle">Dates</dt>
            <dd className="tabular-nums text-ink">
              {ev.startDate} → {ev.endDate} <span className="text-ink-subtle">(checkout free)</span>
            </dd>
            <dt className="text-ink-subtle">Status</dt>
            <dd className="text-ink">
              {ev.status}
              {ev.allocationStatus !== "NOT_APPLICABLE" ? ` · alloc ${ev.allocationStatus.toLowerCase()}` : ""}
            </dd>
            <dt className="text-ink-subtle">UID</dt>
            <dd className="break-all font-mono text-xs text-ink-muted">{ev.externalUid}</dd>
            <dt className="text-ink-subtle">iCal modified</dt>
            <dd className="text-xs text-ink-muted">{ev.icalLastModifiedAt ?? "—"}</dd>
            <dt className="text-ink-subtle">First seen</dt>
            <dd className="text-xs text-ink-muted">{new Date(ev.firstSeenAt).toLocaleString()}</dd>
            <dt className="text-ink-subtle">Last seen</dt>
            <dd className="text-xs text-ink-muted">{new Date(ev.lastSeenAt).toLocaleString()}</dd>
          </dl>

          {ev.source === "MANUAL" ? (
            <div className="mt-4 rounded-xl border border-border p-3.5">
              <div className="text-[11px] font-semibold uppercase tracking-[0.1em] text-ink-subtle">Manual block</div>
              <p className="mt-1 text-xs text-ink-muted">
                Entered by hand — not from a channel feed. Removing it frees {ev.roomName} for {ev.startDate} → {ev.endDate}{" "}
                and reopens those nights on the outbound feeds (when outbound sync is on).
              </p>
              {err ? <p className="mt-2 text-xs text-danger">{err}</p> : null}
              <button
                onClick={unblock}
                disabled={pending}
                className="mt-2.5 inline-flex items-center gap-1.5 rounded-xl border border-danger/40 px-3 py-1.5 text-xs font-semibold text-danger transition-colors hover:bg-danger/10 disabled:opacity-50"
              >
                <X className="h-3.5 w-3.5" strokeWidth={2.5} /> Remove block
              </button>
            </div>
          ) : (
            <p className="mt-4 text-xs text-ink-subtle">
              Neither Airbnb nor Booking.com include the guest&apos;s name in their calendar export — this is all either
              platform exposes.
            </p>
          )}

          {spread.length > 1 ? (
            <p className="mt-3 rounded-xl bg-surface-sunken/70 px-3 py-2 text-xs text-ink">
              This booking blocks {spread.length} rooms: <b>{spread.join(", ")}</b>
            </p>
          ) : null}

          {ev.pooledAllocationId ? (
            <div className="mt-4 rounded-xl border border-border p-3.5">
              <div className="text-[11px] font-semibold uppercase tracking-[0.1em] text-ink-subtle">
                Reassign suite rooms
              </div>
              <p className="mt-1 text-xs text-ink-muted">
                Pick the exact rooms this 2-Bedroom Suite booking occupies. Confirming locks the assignment.
              </p>
              <div className="mt-2.5 flex flex-wrap gap-2">
                {candidateRooms.map((r) => {
                  const on = picked.includes(r.id);
                  return (
                    <button
                      key={r.id}
                      onClick={() => setPicked(on ? picked.filter((x) => x !== r.id) : [...picked, r.id])}
                      className={cn(
                        "rounded-lg border px-2.5 py-1 text-xs transition-colors",
                        on
                          ? "border-pine bg-pine/10 text-pine"
                          : "border-border text-ink-muted hover:border-ink-subtle",
                      )}
                    >
                      {r.name.split(" — ")[0]}
                    </button>
                  );
                })}
              </div>
              {err ? <p className="mt-2 text-xs text-danger">{err}</p> : null}
              <button
                onClick={reassign}
                disabled={pending || picked.length === 0}
                className={cn(
                  "mt-3 inline-flex items-center gap-1.5 rounded-xl bg-pine px-3.5 py-2 text-xs font-semibold text-cream transition-colors hover:bg-pine-hover",
                  (pending || picked.length === 0) && "opacity-50",
                )}
              >
                Confirm rooms
              </button>
            </div>
          ) : null}
        </div>
      </Surface>
    </div>
  );
}
