"use client";

import { useCallback, useEffect, useState } from "react";
import { apiFetch, Button, Card, CardHead, Field, Pill, cn, inputCls, timeAgo } from "@/components/ui";

interface Room {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  sortOrder: number;
}
interface Listing {
  id: string;
  platform: "AIRBNB" | "BOOKING";
  kind: string;
  listingName: string;
  allocationMode: "FIXED" | "POOL";
  poolUnitsPerBooking: number | null;
  isActive: boolean;
  urlHint: string;
  outboundToken: string;
  rooms: { id: string; name: string; slug: string }[];
  feed: { lastSuccessAt: string | null; lastError: string | null } | null;
  outbound: { generatedAt: string | null; rangeCount: number } | null;
}
type Tab = "listings" | "rooms" | "property";

export function SettingsView() {
  const [tab, setTab] = useState<Tab>("listings");
  const [rooms, setRooms] = useState<Room[]>([]);
  const [listings, setListings] = useState<Listing[]>([]);
  const [config, setConfig] = useState<Record<string, unknown> | null>(null);

  const load = useCallback(async () => {
    const [r, l, c] = await Promise.all([
      apiFetch<{ rooms: Room[] }>("/api/rooms"),
      apiFetch<{ listings: Listing[] }>("/api/listings"),
      apiFetch<{ config: Record<string, unknown> }>("/api/config"),
    ]);
    setRooms(r.rooms);
    setListings(l.listings);
    setConfig(c.config);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div className="space-y-4">
      <h1 className="font-display text-xl font-bold text-ink">Settings</h1>
      <div className="flex gap-1 border-b border-line">
        {(["listings", "rooms", "property"] as Tab[]).map((t) => (
          <button
            key={t}
            onClick={() => setTab(t)}
            className={cn(
              "px-3 py-2 text-sm capitalize",
              tab === t ? "border-b-2 border-pine font-semibold text-pine" : "text-ink-muted hover:text-ink",
            )}
          >
            {t}
          </button>
        ))}
      </div>

      {tab === "listings" ? (
        <div className="space-y-3">
          {listings.map((l) => (
            <ListingCard key={l.id} listing={l} rooms={rooms} onChanged={load} />
          ))}
          <AddListing rooms={rooms} onChanged={load} />
        </div>
      ) : null}

      {tab === "rooms" ? <RoomsPanel rooms={rooms} onChanged={load} /> : null}

      {tab === "property" && config ? <PropertyPanel config={config} onChanged={load} /> : null}
    </div>
  );
}

/* ---------------- listings ---------------- */

function ListingCard({ listing, rooms, onChanged }: { listing: Listing; rooms: Room[]; onChanged: () => void }) {
  const origin = typeof window !== "undefined" ? window.location.origin : "";
  const feedUrl = `${origin}/ical/${listing.platform.toLowerCase()}/${listing.outboundToken}.ics`;
  const [roomIds, setRoomIds] = useState(listing.rooms.map((r) => r.id));
  const [newUrl, setNewUrl] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [raw, setRaw] = useState<string | null>(null);

  async function patch(body: Record<string, unknown>, key: string) {
    setBusy(key);
    setErr(null);
    try {
      await apiFetch(`/api/listings/${listing.id}`, { method: "PATCH", body: JSON.stringify(body) });
      setNewUrl("");
      onChanged();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Failed");
    } finally {
      setBusy(null);
    }
  }

  async function viewRaw() {
    setBusy("raw");
    setErr(null);
    try {
      const d = await apiFetch<{ body: string; bytes: number; httpStatus: number }>(`/api/listings/${listing.id}/raw`);
      setRaw(d.body || "(empty)");
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Fetch failed");
    } finally {
      setBusy(null);
    }
  }

  return (
    <Card>
      <CardHead
        title={
          <span className="flex items-center gap-2">
            <Pill tone={listing.platform}>{listing.platform}</Pill>
            {listing.listingName}
            {listing.allocationMode === "POOL" ? <Pill tone="pine">pool ×{listing.poolUnitsPerBooking}</Pill> : null}
          </span>
        }
        sub={
          listing.feed?.lastError
            ? `error: ${listing.feed.lastError}`
            : `last ok ${timeAgo(listing.feed?.lastSuccessAt)} · outbound ${listing.outbound?.rangeCount ?? 0} range(s)`
        }
        right={
          <label className="flex items-center gap-1.5 text-xs text-ink-muted">
            <input
              type="checkbox"
              checked={listing.isActive}
              onChange={(e) => patch({ isActive: e.target.checked }, "active")}
            />
            active
          </label>
        }
      />
      <div className="space-y-3 p-4">
        <Field as="div" label="Mapped rooms" hint={listing.allocationMode === "POOL" ? "candidate pool for the flexible allocation" : undefined}>
          <div className="flex flex-wrap gap-1.5">
            {rooms.map((r) => {
              const on = roomIds.includes(r.id);
              return (
                <button
                  key={r.id}
                  onClick={() => setRoomIds(on ? roomIds.filter((x) => x !== r.id) : [...roomIds, r.id])}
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
          {JSON.stringify([...roomIds].sort()) !== JSON.stringify(listing.rooms.map((r) => r.id).sort()) ? (
            <Button
              className="mt-2"
              loading={busy === "rooms"}
              disabled={roomIds.length === 0}
              onClick={() => patch({ roomIds }, "rooms")}
            >
              Save room mapping
            </Button>
          ) : null}
        </Field>

        <Field label="Import iCal URL" hint="stored encrypted; never shown in full. Paste a new URL to replace it.">
          <div className="flex flex-col gap-2 sm:flex-row">
            <input className={cn(inputCls, "font-mono text-xs")} value={listing.urlHint} readOnly />
            <input
              className={cn(inputCls, "sm:max-w-xs")}
              placeholder="https://…/new.ics"
              value={newUrl}
              onChange={(e) => setNewUrl(e.target.value)}
            />
            <Button loading={busy === "url"} disabled={!newUrl} onClick={() => patch({ icalImportUrl: newUrl }, "url")}>
              Replace
            </Button>
          </div>
        </Field>

        <Field label="Outbound feed URL" hint="give this to the platform. Rotating invalidates the old URL.">
          <div className="flex flex-col gap-2 sm:flex-row">
            <input className={cn(inputCls, "font-mono text-xs")} value={feedUrl} readOnly />
            <Button onClick={() => navigator.clipboard?.writeText(feedUrl)}>Copy</Button>
            <Button
              variant="danger"
              loading={busy === "rotate"}
              onClick={() => patch({ rotateToken: true }, "rotate")}
            >
              Rotate token
            </Button>
          </div>
        </Field>

        {err ? <p className="text-xs text-crit">{err}</p> : null}

        <div className="flex items-center gap-2">
          <Button loading={busy === "raw"} onClick={viewRaw}>
            View raw source feed
          </Button>
          {raw !== null ? (
            <Button onClick={() => setRaw(null)}>Hide</Button>
          ) : null}
        </div>
        {raw !== null ? (
          <pre className="max-h-80 overflow-auto rounded-lg border border-line bg-[color:var(--snow)] p-3 text-[11px] leading-relaxed">
            {raw}
          </pre>
        ) : null}
      </div>
    </Card>
  );
}

function AddListing({ rooms, onChanged }: { rooms: Room[]; onChanged: () => void }) {
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({
    platform: "AIRBNB",
    kind: "AIRBNB_INDIVIDUAL",
    listingName: "",
    allocationMode: "FIXED",
    poolUnitsPerBooking: 2,
    icalImportUrl: "",
  });
  const [roomIds, setRoomIds] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function create() {
    setBusy(true);
    setErr(null);
    try {
      await apiFetch("/api/listings", {
        method: "POST",
        body: JSON.stringify({
          ...form,
          poolUnitsPerBooking: form.allocationMode === "POOL" ? Number(form.poolUnitsPerBooking) : null,
          roomIds,
        }),
      });
      setOpen(false);
      setForm({ ...form, listingName: "", icalImportUrl: "" });
      setRoomIds([]);
      onChanged();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Failed");
    } finally {
      setBusy(false);
    }
  }

  if (!open)
    return (
      <Button variant="primary" onClick={() => setOpen(true)}>
        + Add listing
      </Button>
    );

  return (
    <Card className="p-4">
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Platform">
          <select
            className={inputCls}
            value={form.platform}
            onChange={(e) => setForm({ ...form, platform: e.target.value })}
          >
            <option value="AIRBNB">Airbnb</option>
            <option value="BOOKING">Booking.com</option>
          </select>
        </Field>
        <Field label="Kind">
          <select className={inputCls} value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value })}>
            <option value="AIRBNB_INDIVIDUAL">Airbnb individual</option>
            <option value="AIRBNB_COMBINED">Airbnb combined</option>
            <option value="BOOKING_ROOMTYPE">Booking room-type</option>
          </select>
        </Field>
        <Field label="Listing name">
          <input
            className={inputCls}
            value={form.listingName}
            onChange={(e) => setForm({ ...form, listingName: e.target.value })}
          />
        </Field>
        <Field label="Allocation">
          <select
            className={inputCls}
            value={form.allocationMode}
            onChange={(e) => setForm({ ...form, allocationMode: e.target.value })}
          >
            <option value="FIXED">Fixed</option>
            <option value="POOL">Pool</option>
          </select>
        </Field>
        {form.allocationMode === "POOL" ? (
          <Field label="Rooms per booking">
            <input
              type="number"
              min={1}
              className={inputCls}
              value={form.poolUnitsPerBooking}
              onChange={(e) => setForm({ ...form, poolUnitsPerBooking: Number(e.target.value) })}
            />
          </Field>
        ) : null}
        <Field label="Import iCal URL">
          <input
            className={inputCls}
            placeholder="https://…"
            value={form.icalImportUrl}
            onChange={(e) => setForm({ ...form, icalImportUrl: e.target.value })}
          />
        </Field>
      </div>
      <Field as="div" label={form.allocationMode === "POOL" ? "Candidate pool rooms" : "Mapped rooms"}>
        <div className="flex flex-wrap gap-1.5">
          {rooms.map((r) => {
            const on = roomIds.includes(r.id);
            return (
              <button
                key={r.id}
                onClick={() => setRoomIds(on ? roomIds.filter((x) => x !== r.id) : [...roomIds, r.id])}
                className={cn(
                  "rounded-lg border px-2 py-1 text-xs",
                  on ? "border-pine bg-pine/10 text-pine" : "border-line text-ink-muted",
                )}
              >
                {r.name.split(" — ")[0]}
              </button>
            );
          })}
        </div>
      </Field>
      {err ? <p className="mt-2 text-xs text-crit">{err}</p> : null}
      <div className="mt-3 flex gap-2">
        <Button variant="primary" loading={busy} disabled={!form.listingName || !form.icalImportUrl || roomIds.length === 0} onClick={create}>
          Create
        </Button>
        <Button onClick={() => setOpen(false)}>Cancel</Button>
      </div>
    </Card>
  );
}

/* ---------------- rooms ---------------- */

function RoomsPanel({ rooms, onChanged }: { rooms: Room[]; onChanged: () => void }) {
  const [nw, setNw] = useState({ name: "", slug: "", description: "" });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function add() {
    setBusy(true);
    setErr(null);
    try {
      await apiFetch("/api/rooms", { method: "POST", body: JSON.stringify(nw) });
      setNw({ name: "", slug: "", description: "" });
      onChanged();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Failed");
    } finally {
      setBusy(false);
    }
  }
  async function del(id: string) {
    try {
      await apiFetch(`/api/rooms/${id}`, { method: "DELETE" });
      onChanged();
    } catch (e) {
      alert(e instanceof Error ? e.message : "Failed");
    }
  }

  return (
    <Card>
      <CardHead title="Rooms" sub="The canonical availability unit. Detach from all listings before deleting." />
      <ul className="divide-y divide-line">
        {rooms.map((r) => (
          <li key={r.id} className="flex items-center justify-between px-4 py-2.5 text-sm">
            <div>
              <span className="font-medium text-ink">{r.name}</span>
              <span className="ml-2 font-mono text-xs text-ink-muted">{r.slug}</span>
              {r.description ? <div className="text-xs text-ink-muted">{r.description}</div> : null}
            </div>
            <Button variant="danger" onClick={() => del(r.id)}>
              Delete
            </Button>
          </li>
        ))}
      </ul>
      <div className="grid gap-2 border-t border-line p-4 sm:grid-cols-3">
        <input className={inputCls} placeholder="Name" value={nw.name} onChange={(e) => setNw({ ...nw, name: e.target.value })} />
        <input
          className={cn(inputCls, "font-mono text-xs")}
          placeholder="slug-like-this"
          value={nw.slug}
          onChange={(e) => setNw({ ...nw, slug: e.target.value })}
        />
        <input
          className={inputCls}
          placeholder="Description (optional)"
          value={nw.description}
          onChange={(e) => setNw({ ...nw, description: e.target.value })}
        />
      </div>
      {err ? <p className="px-4 pb-2 text-xs text-crit">{err}</p> : null}
      <div className="px-4 pb-4">
        <Button variant="primary" loading={busy} disabled={!nw.name || !nw.slug} onClick={add}>
          Add room
        </Button>
      </div>
    </Card>
  );
}

/* ---------------- property config ---------------- */

const NUM_FIELDS: { key: string; label: string; min: number; max: number }[] = [
  { key: "pollIntervalSeconds", label: "Poll interval (seconds)", min: 60, max: 3600 },
  { key: "bufferDaysBefore", label: "Buffer days before", min: 0, max: 30 },
  { key: "bufferDaysAfter", label: "Buffer days after", min: 0, max: 30 },
  { key: "noSyncAlertMinutes", label: "No-sync alert (minutes)", min: 5, max: 1440 },
  { key: "truncatedFeedDropPct", label: "Truncated-feed drop %", min: 10, max: 95 },
];
const BOOL_FIELDS: { key: string; label: string }[] = [
  { key: "conflictWidensBlocks", label: "Widen blocks while a conflict is open" },
  { key: "unknownStatusBlocks", label: "Treat UNKNOWN events as blocking" },
  { key: "poolAutoReallocateProvisional", label: "Auto-reallocate provisional pool bookings" },
];

function PropertyPanel({ config, onChanged }: { config: Record<string, unknown>; onChanged: () => void }) {
  const [form, setForm] = useState<Record<string, unknown>>(config);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  async function save() {
    setBusy(true);
    setMsg(null);
    const body: Record<string, unknown> = {
      name: form.name,
      timezone: form.timezone,
      outboundSyncEnabled: Boolean(form.outboundSyncEnabled),
    };
    for (const f of NUM_FIELDS) body[f.key] = Number(form[f.key]);
    for (const f of BOOL_FIELDS) body[f.key] = Boolean(form[f.key]);
    try {
      const d = await apiFetch<{ config: Record<string, unknown> }>("/api/config", {
        method: "PATCH",
        body: JSON.stringify(body),
      });
      setForm(d.config);
      setMsg("Saved.");
      onChanged();
    } catch (e) {
      setMsg(e instanceof Error ? e.message : "Failed");
    } finally {
      setBusy(false);
    }
  }

  const outboundOn = Boolean(form.outboundSyncEnabled);
  return (
    <Card className="p-4">
      <div
        className={cn(
          "mb-4 rounded-lg border p-3",
          outboundOn ? "border-ok/50 bg-ok/10" : "border-warn/50 bg-warn/10",
        )}
      >
        <label className="flex items-center gap-2 text-sm font-semibold text-ink">
          <input
            type="checkbox"
            checked={outboundOn}
            onChange={(e) => setForm({ ...form, outboundSyncEnabled: e.target.checked })}
          />
          Outbound sync enabled
        </label>
        <p className="mt-1 text-xs text-ink-muted">
          When off (the default), every <span className="font-mono">/ical/*</span> feed served to Airbnb / Booking.com is
          an empty, fully-available calendar — nothing gets blocked externally no matter what the internal availability
          says. Inbound sync and all dashboard views keep working. Turn on only once the feed URLs are wired up
          correctly and you want real blocked dates to propagate.
        </p>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Property name">
          <input className={inputCls} value={String(form.name ?? "")} onChange={(e) => setForm({ ...form, name: e.target.value })} />
        </Field>
        <Field label="Timezone (IANA)">
          <input
            className={inputCls}
            value={String(form.timezone ?? "")}
            onChange={(e) => setForm({ ...form, timezone: e.target.value })}
          />
        </Field>
        {NUM_FIELDS.map((f) => (
          <Field key={f.key} label={f.label}>
            <input
              type="number"
              min={f.min}
              max={f.max}
              className={inputCls}
              value={Number(form[f.key] ?? 0)}
              onChange={(e) => setForm({ ...form, [f.key]: e.target.value })}
            />
          </Field>
        ))}
      </div>
      <div className="mt-3 space-y-1.5">
        {BOOL_FIELDS.map((f) => (
          <label key={f.key} className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={Boolean(form[f.key])}
              onChange={(e) => setForm({ ...form, [f.key]: e.target.checked })}
            />
            {f.label}
          </label>
        ))}
      </div>
      {msg ? <p className="mt-3 text-sm text-ink">{msg}</p> : null}
      <Button variant="primary" className="mt-3" loading={busy} onClick={save}>
        Save settings
      </Button>
    </Card>
  );
}
