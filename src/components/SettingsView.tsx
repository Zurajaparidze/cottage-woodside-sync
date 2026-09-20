"use client";

import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from "react";
import { Check, ChevronDown, Copy, Plus, RotateCw, Trash2 } from "lucide-react";
import { apiFetch, timeAgo } from "@/components/ui";
import { ChannelBadge, SectionHeading, StatusBadge, Surface, cn } from "@/components/ds";
import { MAX_PRICE_MINOR, minorToMajorString, parsePriceToMinor } from "@/components/priceInput";
import type { CompetitorView } from "@/domain/market";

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
type Tab = "property" | "rooms" | "channels" | "pricing" | "competitors" | "sync";

const TABS: { key: Tab; label: string }[] = [
  { key: "property", label: "Property" },
  { key: "rooms", label: "Rooms" },
  { key: "channels", label: "Channels" },
  { key: "pricing", label: "Pricing" },
  { key: "competitors", label: "Competitors" },
  { key: "sync", label: "Sync" },
];

const field = "w-full rounded-xl border border-border bg-card px-3 py-2 text-sm text-ink outline-none transition-colors focus:border-pine";
const btnGhost =
  "inline-flex items-center gap-1.5 rounded-xl border border-border bg-card px-3 py-2 text-xs font-semibold text-ink-muted transition-colors hover:text-ink disabled:opacity-50";
const btnPrimary =
  "inline-flex items-center gap-1.5 rounded-xl bg-pine px-3.5 py-2 text-xs font-semibold text-cream transition-colors hover:bg-pine-hover disabled:opacity-50";
const btnDanger =
  "inline-flex items-center gap-1.5 rounded-xl border border-danger/40 px-3 py-2 text-xs font-semibold text-danger transition-colors hover:bg-danger/10 disabled:opacity-50";

function Label({ children, hint, htmlFor }: { children: ReactNode; hint?: ReactNode; htmlFor?: string }) {
  const inner = (
    <>
      <span className="block text-[11px] font-semibold uppercase tracking-[0.1em] text-ink-subtle">{children}</span>
      {hint ? <span className="mt-0.5 block text-xs text-ink-muted">{hint}</span> : null}
    </>
  );
  return htmlFor ? (
    <label htmlFor={htmlFor} className="mb-1.5 block">
      {inner}
    </label>
  ) : (
    <div className="mb-1.5 block">{inner}</div>
  );
}

export function SettingsView() {
  const [tab, setTab] = useState<Tab>("property");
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
    <div className="space-y-6">
      <header>
        <h1 className="font-display text-2xl font-medium text-ink">Settings</h1>
        <p className="mt-1 text-sm text-ink-muted">Property details, rooms, channel connections, and sync behaviour.</p>
      </header>

      <div className="flex gap-1 overflow-x-auto border-b border-border">
        {TABS.map((t) => (
          <button
            key={t.key}
            onClick={() => setTab(t.key)}
            className={cn(
              "relative whitespace-nowrap px-3.5 py-2.5 text-sm transition-colors",
              tab === t.key ? "font-semibold text-pine" : "text-ink-muted hover:text-ink",
            )}
          >
            {t.label}
            {tab === t.key ? <span className="absolute inset-x-2 -bottom-px h-0.5 rounded-full bg-pine" /> : null}
          </button>
        ))}
      </div>

      {tab === "property" && config ? <PropertySection config={config} onChanged={load} /> : null}
      {tab === "rooms" ? <RoomsPanel rooms={rooms} onChanged={load} /> : null}
      {tab === "channels" ? (
        <div className="space-y-4">
          <SectionHeading
            title="Channel connections"
            hint={`${listings.length} listing${listings.length === 1 ? "" : "s"} — import URLs are stored encrypted and never shown in full`}
          />
          {listings.map((l) => (
            <ListingCard key={l.id} listing={l} rooms={rooms} onChanged={load} />
          ))}
          <AddListing rooms={rooms} onChanged={load} />
        </div>
      ) : null}
      {tab === "pricing" ? <PricingPanel /> : null}
      {tab === "competitors" ? <CompetitorsPanel /> : null}
      {tab === "sync" && config ? <SyncSection config={config} onChanged={load} /> : null}
    </div>
  );
}

/* ---------------- pricing (Phase 2 — the only source of "current price") ---------------- */

type PricePlatform = "AIRBNB" | "BOOKING";
const PRICE_PLATFORMS: PricePlatform[] = ["AIRBNB", "BOOKING"];
const PLATFORM_LABEL: Record<PricePlatform, string> = { AIRBNB: "Airbnb", BOOKING: "Booking.com" };

interface PlatformPrices {
  currency: string;
  base: { id: string; amountMinor: number; note: string | null } | null;
  overrides: { id: string; amountMinor: number; startDate: string; endDate: string; note: string | null }[];
}
interface PriceRoom {
  id: string;
  name: string;
  platforms: Record<PricePlatform, PlatformPrices>;
}

const MAX_PRICE_MAJOR = MAX_PRICE_MINOR / 100;

function PricingPanel() {
  const [rooms, setRooms] = useState<PriceRoom[]>([]);
  const [loaded, setLoaded] = useState(false);

  const load = useCallback(async () => {
    const d = await apiFetch<{ rooms: PriceRoom[] }>("/api/prices");
    setRooms(d.rooms);
    setLoaded(true);
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div className="space-y-4">
      <SectionHeading
        title="Room prices"
        hint='Manual entry — the ONLY source of "current price". Airbnb and Booking.com are priced separately, each in its own currency; the two are never combined or converted. A base price per channel plus optional dated overrides (overrides win for their nights).'
      />
      {!loaded ? <Surface className="p-5 text-sm text-ink-muted">Loading…</Surface> : null}
      {rooms.map((room) => (
        <Surface key={room.id} className="space-y-4 p-5">
          <div className="font-display text-[15px] font-medium text-ink">{room.name.split(" — ")[0]}</div>
          <div className="grid gap-4 md:grid-cols-2">
            {PRICE_PLATFORMS.map((p) => (
              <PlatformPriceBlock key={p} roomId={room.id} platform={p} data={room.platforms[p]} onChanged={load} />
            ))}
          </div>
        </Surface>
      ))}
    </div>
  );
}

function PlatformPriceBlock({
  roomId,
  platform,
  data,
  onChanged,
}: {
  roomId: string;
  platform: PricePlatform;
  data: PlatformPrices;
  onChanged: () => void;
}) {
  const [base, setBase] = useState(data.base ? minorToMajorString(data.base.amountMinor) : "");
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [ov, setOv] = useState({ amount: "", startDate: "", endDate: "" });
  const cur = data.currency;

  async function post(body: Record<string, unknown>) {
    await apiFetch("/api/prices", { method: "POST", body: JSON.stringify({ roomId, platform, ...body }) });
  }

  async function saveBase() {
    const amountMinor = parsePriceToMinor(base);
    if (amountMinor == null) return setErr(`Enter a valid ${cur} price — a positive number like 120 or 120.50.`);
    if (amountMinor > MAX_PRICE_MINOR) return setErr(`Price is too large (max ${MAX_PRICE_MAJOR.toLocaleString()}).`);
    setBusy("base");
    setErr(null);
    try {
      await post({ amountMinor });
      onChanged();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Save failed — the price was not stored. Try again.");
    } finally {
      setBusy(null);
    }
  }

  async function addOverride() {
    const amountMinor = parsePriceToMinor(ov.amount);
    if (amountMinor == null) return setErr(`Enter a valid override amount — a positive ${cur} number like 150 or 150.50.`);
    if (amountMinor > MAX_PRICE_MINOR) return setErr(`Override amount is too large (max ${MAX_PRICE_MAJOR.toLocaleString()}).`);
    if (!ov.startDate || !ov.endDate) return setErr("Pick both a From and a To date for the override.");
    if (ov.endDate <= ov.startDate) {
      return setErr("The To date must be after From — it is exclusive, so for a single night set To to the next day.");
    }
    setBusy("ov");
    setErr(null);
    try {
      await post({ amountMinor, startDate: ov.startDate, endDate: ov.endDate });
      setOv({ amount: "", startDate: "", endDate: "" });
      onChanged();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Save failed — the override was not stored. Try again.");
    } finally {
      setBusy(null);
    }
  }

  async function delOverride(id: string) {
    await apiFetch(`/api/prices/${id}`, { method: "DELETE" }).catch(() => {});
    onChanged();
  }

  return (
    <div className="space-y-3 rounded-xl border border-border p-4">
      <div className="flex items-end gap-2">
        <div>
          <Label>
            {PLATFORM_LABEL[platform]} price / night ({cur})
          </Label>
          <input
            className={cn(field, "w-32")}
            inputMode="decimal"
            value={base}
            onChange={(e) => setBase(e.target.value)}
            placeholder={data.base ? undefined : "not set"}
          />
        </div>
        <button className={btnGhost} disabled={busy === "base"} onClick={saveBase}>
          Save
        </button>
      </div>

      {data.overrides.length > 0 ? (
        <ul className="divide-y divide-border rounded-xl border border-border">
          {data.overrides.map((o) => (
            <li key={o.id} className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
              <span className="tabular-nums text-ink">
                {new Intl.NumberFormat("en-US", { style: "currency", currency: cur, maximumFractionDigits: 2 }).format(o.amountMinor / 100)}
                <span className="ml-2 text-ink-muted">
                  {o.startDate} → {o.endDate}
                </span>
              </span>
              <button className={btnDanger} onClick={() => delOverride(o.id)}>
                <Trash2 className="h-3.5 w-3.5" strokeWidth={2.5} />
              </button>
            </li>
          ))}
        </ul>
      ) : null}

      <div className="flex flex-wrap items-end gap-2">
        <div>
          <Label>Override ({cur})</Label>
          <input className={cn(field, "w-24")} inputMode="decimal" value={ov.amount} onChange={(e) => setOv({ ...ov, amount: e.target.value })} />
        </div>
        <div>
          <Label>From</Label>
          <input type="date" className={cn(field, "w-36")} value={ov.startDate} onChange={(e) => setOv({ ...ov, startDate: e.target.value })} />
        </div>
        <div>
          <Label>To (excl.)</Label>
          <input type="date" className={cn(field, "w-36")} value={ov.endDate} onChange={(e) => setOv({ ...ov, endDate: e.target.value })} />
        </div>
        <button className={btnGhost} disabled={busy === "ov"} onClick={addOverride}>
          <Plus className="h-3.5 w-3.5" strokeWidth={2.5} /> Add
        </button>
      </div>
      {err ? (
        <p role="alert" className="rounded-lg border border-danger/40 bg-danger/10 px-2.5 py-1.5 text-xs font-medium text-danger">
          {err}
        </p>
      ) : null}
    </div>
  );
}

/* ---------------- competitors (Phase 3 — manually curated market intelligence) ---------------- */

const SEGMENTS = ["BUDGET", "MID", "PREMIUM"] as const;
const BUCKET_TONE: Record<string, "healthy" | "highlight" | "neutral"> = {
  STRONG: "healthy",
  MODERATE: "highlight",
  WEAK: "neutral",
};
const COMPONENT_LABEL: Record<string, string> = {
  location: "Location",
  propertyType: "Property type",
  capacity: "Capacity & bedrooms",
  amenityOverlap: "Amenity overlap",
  ratingSignal: "Rating evidence",
  segmentAlignment: "Price segment",
  manualPriority: "Admin priority",
};
const todayIso = () => new Date().toISOString().slice(0, 10);

function CompetitorsPanel() {
  const [rows, setRows] = useState<CompetitorView[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [name, setName] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const d = await apiFetch<{ competitors: CompetitorView[] }>("/api/competitors");
    setRows(d.competitors);
    setLoaded(true);
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  async function addCompetitor(e: FormEvent) {
    e.preventDefault();
    if (!name.trim()) return setErr("Give the competitor a name.");
    setBusy(true);
    setErr(null);
    try {
      await apiFetch("/api/competitors", { method: "POST", body: JSON.stringify({ name: name.trim() }) });
      setName("");
      await load();
    } catch (ex) {
      setErr(ex instanceof Error ? ex.message : "Could not add competitor.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      <SectionHeading
        title="Comparable properties"
        hint="Manually curated. No data is collected from Airbnb or Booking.com — you enter every field, including any observed price, by hand. Each price you log is kept as a dated snapshot, building a compliant history over time."
      />

      <Surface className="p-4">
        <form onSubmit={addCompetitor} aria-label="Add competitor" className="flex flex-wrap items-end gap-2">
          <div className="flex-1 min-w-[220px]">
            <Label htmlFor="new-competitor">Competitor name</Label>
            <input
              id="new-competitor"
              className={field}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Pine Ridge Chalet"
            />
          </div>
          <button type="submit" className={btnPrimary} disabled={busy}>
            <Plus className="h-3.5 w-3.5" strokeWidth={2.5} /> Add
          </button>
        </form>
        {err ? (
          <p role="alert" className="mt-2 rounded-lg border border-danger/40 bg-danger/10 px-2.5 py-1.5 text-xs font-medium text-danger">
            {err}
          </p>
        ) : null}
      </Surface>

      {!loaded ? <Surface className="p-5 text-sm text-ink-muted">Loading…</Surface> : null}
      {loaded && rows.length === 0 ? (
        <Surface className="p-5 text-sm text-ink-muted">
          No competitors yet. Add a few comparable local properties to unlock the Market Pulse section on Overview.
        </Surface>
      ) : null}
      {rows.map((c) => (
        <CompetitorCard key={c.id} competitor={c} onChanged={load} />
      ))}
    </div>
  );
}

function CompetitorCard({ competitor: c, onChanged }: { competitor: CompetitorView; onChanged: () => Promise<void> | void }) {
  const [open, setOpen] = useState(false);
  const [showLog, setShowLog] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  // editable fields (initialised from props; a full reload re-seeds on remount)
  const [f, setF] = useState({
    distanceKm: c.distanceKm?.toString() ?? "",
    propertyType: c.propertyType ?? "",
    bedrooms: c.bedrooms?.toString() ?? "",
    capacity: c.capacity?.toString() ?? "",
    amenities: c.amenities.join(", "),
    rating: c.rating?.toString() ?? "",
    reviewCount: c.reviewCount?.toString() ?? "",
    priceSegment: c.priceSegment ?? "",
    manualPriority: c.manualPriority,
  });
  const [log, setLog] = useState({ amount: "", currency: "GEL", observedOn: todayIso(), note: "" });

  const numOrNull = (s: string) => (s.trim() === "" ? null : Number(s));

  async function patch(body: Record<string, unknown>, key: string) {
    setBusy(key);
    setErr(null);
    try {
      await apiFetch(`/api/competitors/${c.id}`, { method: "PATCH", body: JSON.stringify(body) });
      await onChanged();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Update failed.");
    } finally {
      setBusy(null);
    }
  }

  async function saveDetails() {
    await patch(
      {
        distanceKm: numOrNull(f.distanceKm),
        propertyType: f.propertyType.trim() || null,
        bedrooms: numOrNull(f.bedrooms),
        capacity: numOrNull(f.capacity),
        amenities: f.amenities
          .split(",")
          .map((a) => a.trim().toLowerCase().replace(/\s+/g, "_"))
          .filter(Boolean),
        rating: numOrNull(f.rating),
        reviewCount: numOrNull(f.reviewCount),
        priceSegment: f.priceSegment || null,
        manualPriority: f.manualPriority,
      },
      "details",
    );
  }

  async function logObservation() {
    const amountMinor = parsePriceToMinor(log.amount);
    if (amountMinor == null) return setErr("Enter a valid observed price — e.g. 280 or 1,250.");
    if (amountMinor > MAX_PRICE_MINOR) return setErr(`Price is too large (max ${MAX_PRICE_MAJOR.toLocaleString()}).`);
    if (!log.observedOn) return setErr("Pick the date you observed this price.");
    setBusy("log");
    setErr(null);
    try {
      await apiFetch(`/api/competitors/${c.id}/observations`, {
        method: "POST",
        body: JSON.stringify({
          amountMinor,
          currency: log.currency.trim().toUpperCase() || "GEL",
          observedOn: log.observedOn,
          note: log.note.trim() || null,
        }),
      });
      setLog({ amount: "", currency: log.currency, observedOn: todayIso(), note: "" });
      setShowLog(false);
      await onChanged();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not log the observed price.");
    } finally {
      setBusy(null);
    }
  }

  async function remove() {
    if (!confirm(`Delete "${c.name}" and its logged price history? Use "Disable" to just stop tracking it.`)) return;
    setBusy("delete");
    await apiFetch(`/api/competitors/${c.id}`, { method: "DELETE" }).catch(() => {});
    await onChanged();
  }

  const cmp = c.comparability;

  return (
    <Surface className={cn("space-y-3 p-5", !c.enabled && "opacity-60")}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
        <span className="font-display text-[15px] font-medium text-ink">{c.name}</span>
        <StatusBadge tone={BUCKET_TONE[cmp.bucket] ?? "neutral"} size="sm">
          {cmp.bucket.toLowerCase()} · {cmp.score.toFixed(2)}
        </StatusBadge>
        <StatusBadge tone={cmp.included ? "healthy" : "neutral"} size="sm" dot>
          {cmp.included ? "counted" : "not counted"}
        </StatusBadge>
        {c.pinned ? <StatusBadge tone="highlight" size="sm">pinned</StatusBadge> : null}
        {!c.enabled ? <StatusBadge tone="warning" size="sm">disabled</StatusBadge> : null}
        <span className="text-xs text-ink-subtle">
          {c.observationCount} logged price{c.observationCount === 1 ? "" : "s"}
          {c.latestObservation
            ? ` · latest ${(c.latestObservation.amountMinor / 100).toLocaleString()} ${c.latestObservation.currency} on ${c.latestObservation.observedOn}`
            : " · none yet"}
        </span>
        <button
          onClick={() => setOpen((v) => !v)}
          className="ml-auto inline-flex items-center gap-1 text-xs font-semibold text-ink-muted hover:text-ink"
        >
          <ChevronDown className={cn("h-3.5 w-3.5 transition-transform", open && "rotate-180")} strokeWidth={2.5} />
          Why this score
        </button>
      </div>

      <p className="text-xs text-ink-muted">{cmp.includeReason}</p>

      {open ? (
        <div className="rounded-xl bg-surface-sunken/60 p-3">
          <table className="w-full text-xs">
            <thead className="text-ink-subtle">
              <tr className="text-left">
                <th className="pb-1 font-semibold">Component</th>
                <th className="pb-1 font-semibold tabular-nums">Value</th>
                <th className="pb-1 font-semibold tabular-nums">× Weight</th>
                <th className="pb-1 font-semibold tabular-nums">= Contribution</th>
                <th className="pb-1 font-semibold">Why</th>
              </tr>
            </thead>
            <tbody className="text-ink-muted">
              {Object.entries(cmp.components).map(([key, comp]) => (
                <tr key={key} className="border-t border-border/60">
                  <td className="py-1 pr-2 font-medium text-ink">{COMPONENT_LABEL[key] ?? key}</td>
                  <td className="py-1 pr-2 tabular-nums">{comp.value.toFixed(2)}</td>
                  <td className="py-1 pr-2 tabular-nums">{comp.weight.toFixed(2)}</td>
                  <td className="py-1 pr-2 tabular-nums text-ink">{comp.contribution.toFixed(3)}</td>
                  <td className="py-1 text-ink-subtle">{comp.note}</td>
                </tr>
              ))}
              <tr className="border-t border-border">
                <td className="py-1 pr-2 font-semibold text-ink" colSpan={3}>
                  Comparability score
                </td>
                <td className="py-1 pr-2 font-semibold tabular-nums text-ink">{cmp.score.toFixed(2)}</td>
                <td />
              </tr>
            </tbody>
          </table>
        </div>
      ) : null}

      {/* toggles */}
      <div className="flex flex-wrap items-center gap-2">
        <button
          className={btnGhost}
          disabled={busy != null}
          onClick={() => patch({ enabled: !c.enabled }, "enabled")}
        >
          {c.enabled ? "Disable" : "Enable"}
        </button>
        <button className={btnGhost} disabled={busy != null} onClick={() => patch({ pinned: !c.pinned }, "pinned")}>
          {c.pinned ? "Unpin" : "Pin (force include)"}
        </button>
        <label className="inline-flex items-center gap-1.5 text-xs text-ink-muted">
          Priority
          <select
            className={cn(field, "w-16 px-2 py-1")}
            value={f.manualPriority}
            onChange={(e) => {
              const v = Number(e.target.value);
              setF({ ...f, manualPriority: v });
              void patch({ manualPriority: v }, "priority");
            }}
          >
            {[-2, -1, 0, 1, 2].map((n) => (
              <option key={n} value={n}>
                {n > 0 ? `+${n}` : n}
              </option>
            ))}
          </select>
        </label>
        <button className={btnGhost} disabled={busy != null} onClick={() => setShowLog((v) => !v)}>
          <Plus className="h-3.5 w-3.5" strokeWidth={2.5} /> Log observed price
        </button>
        <button className={btnDanger} disabled={busy != null} onClick={remove}>
          <Trash2 className="h-3.5 w-3.5" strokeWidth={2.5} />
        </button>
      </div>

      {showLog ? (
        <div className="flex flex-wrap items-end gap-2 rounded-xl border border-border p-3">
          <div>
            <Label>Observed price</Label>
            <input
              className={cn(field, "w-28")}
              inputMode="decimal"
              value={log.amount}
              onChange={(e) => setLog({ ...log, amount: e.target.value })}
              placeholder="280"
            />
          </div>
          <div>
            <Label>Currency</Label>
            <input
              className={cn(field, "w-20 uppercase")}
              value={log.currency}
              onChange={(e) => setLog({ ...log, currency: e.target.value })}
            />
          </div>
          <div>
            <Label>Observed on</Label>
            <input
              type="date"
              className={cn(field, "w-40")}
              max={todayIso()}
              value={log.observedOn}
              onChange={(e) => setLog({ ...log, observedOn: e.target.value })}
            />
          </div>
          <div className="flex-1 min-w-[160px]">
            <Label>Note (optional)</Label>
            <input
              className={field}
              value={log.note}
              onChange={(e) => setLog({ ...log, note: e.target.value })}
              placeholder="weekend rate, 2-night min"
            />
          </div>
          <button className={btnPrimary} disabled={busy === "log"} onClick={logObservation}>
            Save snapshot
          </button>
        </div>
      ) : null}

      {/* editable profile */}
      <details className="rounded-xl border border-border">
        <summary className="cursor-pointer px-3 py-2 text-xs font-semibold text-ink-muted">Edit profile</summary>
        <div className="space-y-2 px-3 pb-3">
          <div className="grid gap-2 sm:grid-cols-3">
            <FieldInput label="Distance (km)" value={f.distanceKm} onChange={(v) => setF({ ...f, distanceKm: v })} />
            <FieldInput label="Property type" value={f.propertyType} onChange={(v) => setF({ ...f, propertyType: v })} />
            <div>
              <Label>Price segment</Label>
              <select className={field} value={f.priceSegment} onChange={(e) => setF({ ...f, priceSegment: e.target.value })}>
                <option value="">—</option>
                {SEGMENTS.map((s) => (
                  <option key={s} value={s}>
                    {s.toLowerCase()}
                  </option>
                ))}
              </select>
            </div>
            <FieldInput label="Bedrooms" value={f.bedrooms} onChange={(v) => setF({ ...f, bedrooms: v })} />
            <FieldInput label="Capacity" value={f.capacity} onChange={(v) => setF({ ...f, capacity: v })} />
            <FieldInput label="Rating (0–5)" value={f.rating} onChange={(v) => setF({ ...f, rating: v })} />
            <FieldInput label="Review count" value={f.reviewCount} onChange={(v) => setF({ ...f, reviewCount: v })} />
          </div>
          <div>
            <Label hint="comma-separated tags — mountain view, hot tub, breakfast, parking, ski in out, hiking trailhead …">
              Amenities
            </Label>
            <input className={field} value={f.amenities} onChange={(e) => setF({ ...f, amenities: e.target.value })} />
          </div>
          <button className={btnGhost} disabled={busy === "details"} onClick={saveDetails}>
            Save profile
          </button>
        </div>
      </details>

      {c.observations.length > 0 ? (
        <details className="rounded-xl border border-border">
          <summary className="cursor-pointer px-3 py-2 text-xs font-semibold text-ink-muted">
            Price history ({c.observations.length} snapshot{c.observations.length === 1 ? "" : "s"}, append-only)
          </summary>
          <ul className="divide-y divide-border px-3 pb-2 text-xs">
            {c.observations.map((o) => (
              <li key={o.id} className="flex flex-wrap gap-x-3 py-1.5 text-ink-muted">
                <span className="tabular-nums text-ink">
                  {(o.amountMinor / 100).toLocaleString()} {o.currency}
                </span>
                <span className="tabular-nums">observed {o.observedOn}</span>
                <span className="text-ink-subtle">logged {new Date(o.loggedAtIso).toLocaleDateString()}</span>
                {o.note ? <span className="text-ink-subtle">· {o.note}</span> : null}
              </li>
            ))}
          </ul>
        </details>
      ) : null}

      {err ? (
        <p role="alert" className="rounded-lg border border-danger/40 bg-danger/10 px-2.5 py-1.5 text-xs font-medium text-danger">
          {err}
        </p>
      ) : null}
    </Surface>
  );
}

function FieldInput({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  return (
    <div>
      <Label>{label}</Label>
      <input className={field} value={value} onChange={(e) => onChange(e.target.value)} />
    </div>
  );
}

/* ---------------- channels ---------------- */

function ListingCard({ listing, rooms, onChanged }: { listing: Listing; rooms: Room[]; onChanged: () => void }) {
  const origin = typeof window !== "undefined" ? window.location.origin : "";
  const feedUrl = `${origin}/ical/${listing.platform.toLowerCase()}/${listing.outboundToken}.ics`;
  const [roomIds, setRoomIds] = useState(listing.rooms.map((r) => r.id));
  const [newUrl, setNewUrl] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [raw, setRaw] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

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

  const mappingChanged =
    JSON.stringify([...roomIds].sort()) !== JSON.stringify(listing.rooms.map((r) => r.id).sort());

  return (
    <Surface className={cn("overflow-hidden", !listing.isActive && "opacity-70")}>
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-5 py-3.5">
        <div className="flex flex-wrap items-center gap-2">
          <ChannelBadge channel={listing.platform} />
          <span className="font-display text-[15px] font-medium text-ink">{listing.listingName}</span>
          {listing.allocationMode === "POOL" ? (
            <StatusBadge tone="info" size="sm">
              pool ×{listing.poolUnitsPerBooking}
            </StatusBadge>
          ) : null}
          {listing.feed?.lastError ? (
            <StatusBadge tone="critical" size="sm">
              {listing.feed.lastError}
            </StatusBadge>
          ) : (
            <span className="text-xs text-ink-subtle">
              last ok {timeAgo(listing.feed?.lastSuccessAt)} · outbound {listing.outbound?.rangeCount ?? 0} range(s)
            </span>
          )}
        </div>
        <label className="flex cursor-pointer items-center gap-2 text-xs text-ink-muted">
          <input
            type="checkbox"
            className="accent-pine"
            checked={listing.isActive}
            onChange={(e) => patch({ isActive: e.target.checked }, "active")}
          />
          Active
        </label>
      </div>

      <div className="space-y-4 p-5">
        <div>
          <Label hint={listing.allocationMode === "POOL" ? "Candidate pool for the flexible allocation" : undefined}>
            Mapped rooms
          </Label>
          <div className="flex flex-wrap gap-1.5">
            {rooms.map((r) => {
              const on = roomIds.includes(r.id);
              return (
                <button
                  key={r.id}
                  onClick={() => setRoomIds(on ? roomIds.filter((x) => x !== r.id) : [...roomIds, r.id])}
                  className={cn(
                    "rounded-lg border px-2.5 py-1 text-xs transition-colors",
                    on ? "border-pine bg-pine/10 text-pine" : "border-border text-ink-muted hover:border-ink-subtle",
                  )}
                >
                  {r.name.split(" — ")[0]}
                </button>
              );
            })}
          </div>
          {mappingChanged ? (
            <button
              className={cn(btnGhost, "mt-2")}
              disabled={busy === "rooms" || roomIds.length === 0}
              onClick={() => patch({ roomIds }, "rooms")}
            >
              Save room mapping
            </button>
          ) : null}
        </div>

        <div>
          <Label hint="Stored encrypted; never shown in full. Paste a new URL to replace it.">Import iCal URL</Label>
          <div className="flex flex-col gap-2 sm:flex-row">
            <input className={cn(field, "font-mono text-xs")} value={listing.urlHint} readOnly />
            <input
              className={cn(field, "sm:max-w-xs")}
              placeholder="https://…/new.ics"
              value={newUrl}
              onChange={(e) => setNewUrl(e.target.value)}
            />
            <button className={btnGhost} disabled={!newUrl || busy === "url"} onClick={() => patch({ icalImportUrl: newUrl }, "url")}>
              Replace
            </button>
          </div>
        </div>

        <div>
          <Label hint="Give this to the platform. Rotating invalidates the old URL immediately.">Outbound feed URL</Label>
          <div className="flex flex-col gap-2 sm:flex-row">
            <input className={cn(field, "font-mono text-xs")} value={feedUrl} readOnly />
            <button
              className={btnGhost}
              onClick={() => {
                navigator.clipboard?.writeText(feedUrl);
                setCopied(true);
                setTimeout(() => setCopied(false), 1500);
              }}
            >
              {copied ? <Check className="h-3.5 w-3.5 text-sage" strokeWidth={2.5} /> : <Copy className="h-3.5 w-3.5" strokeWidth={2.5} />}
              {copied ? "Copied" : "Copy"}
            </button>
            <button className={btnDanger} disabled={busy === "rotate"} onClick={() => patch({ rotateToken: true }, "rotate")}>
              <RotateCw className="h-3.5 w-3.5" strokeWidth={2.5} />
              Rotate token
            </button>
          </div>
        </div>

        {err ? <p className="text-xs text-danger">{err}</p> : null}

        <div>
          <button className={btnGhost} disabled={busy === "raw"} onClick={raw !== null ? () => setRaw(null) : viewRaw}>
            <ChevronDown className={cn("h-3.5 w-3.5 transition-transform", raw !== null && "rotate-180")} strokeWidth={2.5} />
            {raw !== null ? "Hide raw source feed" : "View raw source feed"}
          </button>
          {raw !== null ? (
            <pre className="mt-2 max-h-80 overflow-auto rounded-xl border border-border bg-surface-sunken/70 p-3 text-[11px] leading-relaxed text-ink">
              {raw}
            </pre>
          ) : null}
        </div>
      </div>
    </Surface>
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
      <button className={btnPrimary} onClick={() => setOpen(true)}>
        <Plus className="h-3.5 w-3.5" strokeWidth={2.5} />
        Add listing
      </button>
    );

  return (
    <Surface className="p-5">
     <form aria-label="New listing" onSubmit={(e) => e.preventDefault()}>
      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <Label>Platform</Label>
          <select className={field} value={form.platform} onChange={(e) => setForm({ ...form, platform: e.target.value })}>
            <option value="AIRBNB">Airbnb</option>
            <option value="BOOKING">Booking.com</option>
          </select>
        </div>
        <div>
          <Label>Kind</Label>
          <select className={field} value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value })}>
            <option value="AIRBNB_INDIVIDUAL">Airbnb individual</option>
            <option value="AIRBNB_COMBINED">Airbnb combined</option>
            <option value="BOOKING_ROOMTYPE">Booking room-type</option>
          </select>
        </div>
        <div>
          <Label htmlFor="al-listing-name">Listing name</Label>
          <input
            id="al-listing-name"
            className={field}
            value={form.listingName}
            onChange={(e) => setForm({ ...form, listingName: e.target.value })}
          />
        </div>
        <div>
          <Label>Allocation</Label>
          <select
            className={field}
            value={form.allocationMode}
            onChange={(e) => setForm({ ...form, allocationMode: e.target.value })}
          >
            <option value="FIXED">Fixed</option>
            <option value="POOL">Pool</option>
          </select>
        </div>
        {form.allocationMode === "POOL" ? (
          <div>
            <Label>Rooms per booking</Label>
            <input
              type="number"
              min={1}
              className={field}
              value={form.poolUnitsPerBooking}
              onChange={(e) => setForm({ ...form, poolUnitsPerBooking: Number(e.target.value) })}
            />
          </div>
        ) : null}
        <div>
          <Label htmlFor="al-ical-url">Import iCal URL</Label>
          <input
            id="al-ical-url"
            className={field}
            placeholder="https://…"
            value={form.icalImportUrl}
            onChange={(e) => setForm({ ...form, icalImportUrl: e.target.value })}
          />
        </div>
      </div>
      <div className="mt-4">
        <Label>{form.allocationMode === "POOL" ? "Candidate pool rooms" : "Mapped rooms"}</Label>
        <div className="flex flex-wrap gap-1.5">
          {rooms.map((r) => {
            const on = roomIds.includes(r.id);
            return (
              <button
                key={r.id}
                onClick={() => setRoomIds(on ? roomIds.filter((x) => x !== r.id) : [...roomIds, r.id])}
                className={cn(
                  "rounded-lg border px-2.5 py-1 text-xs transition-colors",
                  on ? "border-pine bg-pine/10 text-pine" : "border-border text-ink-muted hover:border-ink-subtle",
                )}
              >
                {r.name.split(" — ")[0]}
              </button>
            );
          })}
        </div>
      </div>
      {err ? <p className="mt-2 text-xs text-danger">{err}</p> : null}
      <div className="mt-4 flex gap-2">
        <button
          className={btnPrimary}
          disabled={busy || !form.listingName || !form.icalImportUrl || roomIds.length === 0}
          onClick={create}
        >
          Create
        </button>
        <button className={btnGhost} onClick={() => setOpen(false)}>
          Cancel
        </button>
      </div>
     </form>
    </Surface>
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
    <div className="space-y-4">
      <SectionHeading
        title="Physical rooms"
        hint="The canonical availability unit. Detach a room from every listing before deleting it."
      />
      <Surface className="overflow-hidden">
        <ul className="divide-y divide-border">
          {rooms.map((r) => (
            <li key={r.id} className="flex items-center justify-between gap-3 px-5 py-3 text-sm">
              <div className="min-w-0">
                <span className="font-medium text-ink">{r.name}</span>
                <span className="ml-2 font-mono text-xs text-ink-subtle">{r.slug}</span>
                {r.description ? <div className="text-xs text-ink-muted">{r.description}</div> : null}
              </div>
              <button className={btnDanger} onClick={() => del(r.id)}>
                <Trash2 className="h-3.5 w-3.5" strokeWidth={2.5} />
                Delete
              </button>
            </li>
          ))}
        </ul>
        <div className="grid gap-2 border-t border-border p-5 sm:grid-cols-3">
          <input className={field} placeholder="Name" value={nw.name} onChange={(e) => setNw({ ...nw, name: e.target.value })} />
          <input
            className={cn(field, "font-mono text-xs")}
            placeholder="slug-like-this"
            value={nw.slug}
            onChange={(e) => setNw({ ...nw, slug: e.target.value })}
          />
          <input
            className={field}
            placeholder="Description (optional)"
            value={nw.description}
            onChange={(e) => setNw({ ...nw, description: e.target.value })}
          />
        </div>
        {err ? <p className="px-5 pb-2 text-xs text-danger">{err}</p> : null}
        <div className="px-5 pb-5">
          <button className={btnPrimary} disabled={busy || !nw.name || !nw.slug} onClick={add}>
            <Plus className="h-3.5 w-3.5" strokeWidth={2.5} />
            Add room
          </button>
        </div>
      </Surface>
    </div>
  );
}

/* ---------------- property + sync config ---------------- */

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

function useConfigForm(config: Record<string, unknown>, onChanged: () => void) {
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

  return { form, setForm, busy, msg, save };
}

function PropertySection({ config, onChanged }: { config: Record<string, unknown>; onChanged: () => void }) {
  const { form, setForm, busy, msg, save } = useConfigForm(config, onChanged);
  return (
    <div className="space-y-4">
      <SectionHeading title="Property" hint="Name and timezone used across the dashboard and outbound feeds" />
      <Surface className="space-y-4 p-5">
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <Label>Property name</Label>
            <input className={field} value={String(form.name ?? "")} onChange={(e) => setForm({ ...form, name: e.target.value })} />
          </div>
          <div>
            <Label>Timezone (IANA)</Label>
            <input
              className={field}
              value={String(form.timezone ?? "")}
              onChange={(e) => setForm({ ...form, timezone: e.target.value })}
            />
          </div>
        </div>
        {msg ? <p className="text-sm text-ink-muted">{msg}</p> : null}
        <button className={btnPrimary} disabled={busy} onClick={save}>
          Save
        </button>
      </Surface>

      <PublicCalendarLinkPanel config={config} onChanged={onChanged} />
    </div>
  );
}

/**
 * A separate, human-facing link — not the /ical/* machine feed tokens each
 * listing has. No login is required to view it; it shows availability only
 * (see src/app/public-calendar/[token]/page.tsx). Rotating overwrites the
 * token, which immediately invalidates any previously shared link.
 */
function PublicCalendarLinkPanel({ config, onChanged }: { config: Record<string, unknown>; onChanged: () => void }) {
  const token = typeof config.publicCalendarToken === "string" ? config.publicCalendarToken : null;
  const origin = typeof window !== "undefined" ? window.location.origin : "";
  const url = token ? `${origin}/public-calendar/${token}` : "";
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  async function rotate() {
    setBusy(true);
    setErr(null);
    try {
      await apiFetch("/api/config", { method: "PATCH", body: JSON.stringify({ rotatePublicCalendarToken: true }) });
      onChanged();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not generate the link — nothing changed. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Surface className="space-y-3 p-5">
      <Label hint="Shareable — no login required. Shows room availability only, never guest names, booking source, or any other internal detail. Rotating invalidates the old link immediately.">
        Public calendar link
      </Label>
      {token ? (
        <div className="flex flex-col gap-2 sm:flex-row">
          <input className={cn(field, "font-mono text-xs")} value={url} readOnly />
          <button
            className={btnGhost}
            onClick={() => {
              navigator.clipboard?.writeText(url);
              setCopied(true);
              setTimeout(() => setCopied(false), 1500);
            }}
          >
            {copied ? <Check className="h-3.5 w-3.5 text-sage" strokeWidth={2.5} /> : <Copy className="h-3.5 w-3.5" strokeWidth={2.5} />}
            {copied ? "Copied" : "Copy"}
          </button>
          <button className={btnDanger} disabled={busy} onClick={rotate}>
            <RotateCw className="h-3.5 w-3.5" strokeWidth={2.5} />
            Rotate link
          </button>
        </div>
      ) : (
        <button className={btnGhost} disabled={busy} onClick={rotate}>
          Generate link
        </button>
      )}
      {err ? <p className="text-xs text-danger">{err}</p> : null}
    </Surface>
  );
}

function SyncSection({ config, onChanged }: { config: Record<string, unknown>; onChanged: () => void }) {
  const { form, setForm, busy, msg, save } = useConfigForm(config, onChanged);
  const outboundOn = Boolean(form.outboundSyncEnabled);
  return (
    <div className="space-y-4">
      <SectionHeading title="Outbound safety switch" hint="Controls whether real blocked dates are served to the channels" />
      <div
        className={cn(
          "rounded-2xl border p-5",
          outboundOn ? "border-sage/45 bg-sage/12" : "border-terracotta/40 bg-terracotta/10",
        )}
      >
        <label className="flex cursor-pointer items-center gap-2.5 text-sm font-semibold text-ink">
          <input
            type="checkbox"
            className="h-4 w-4 accent-pine"
            checked={outboundOn}
            onChange={(e) => setForm({ ...form, outboundSyncEnabled: e.target.checked })}
          />
          Outbound sync enabled
        </label>
        <p className="mt-2 text-xs text-ink-muted">
          When off (the default), every <span className="font-mono">/ical/*</span> feed served to Airbnb / Booking.com is
          an empty, fully-available calendar — nothing is blocked externally no matter what internal availability says.
          Inbound sync and every dashboard view keep working. Turn on only once the feed URLs are wired up correctly and
          you want real blocked dates to propagate.
        </p>
      </div>

      <SectionHeading title="Sync behaviour" hint="Tuning knobs for the ingestion and canonical-availability engine" />
      <Surface className="space-y-4 p-5">
        <div className="grid gap-4 sm:grid-cols-2">
          {NUM_FIELDS.map((f) => (
            <div key={f.key}>
              <Label>{f.label}</Label>
              <input
                type="number"
                min={f.min}
                max={f.max}
                className={field}
                value={Number(form[f.key] ?? 0)}
                onChange={(e) => setForm({ ...form, [f.key]: e.target.value })}
              />
            </div>
          ))}
        </div>
        <div className="space-y-2 border-t border-border pt-4">
          {BOOL_FIELDS.map((f) => (
            <label key={f.key} className="flex cursor-pointer items-center gap-2.5 text-sm text-ink">
              <input
                type="checkbox"
                className="h-4 w-4 accent-pine"
                checked={Boolean(form[f.key])}
                onChange={(e) => setForm({ ...form, [f.key]: e.target.checked })}
              />
              {f.label}
            </label>
          ))}
        </div>
        {msg ? <p className="text-sm text-ink-muted">{msg}</p> : null}
        <button className={btnPrimary} disabled={busy} onClick={save}>
          Save settings
        </button>
      </Surface>
    </div>
  );
}
