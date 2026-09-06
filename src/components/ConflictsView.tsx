"use client";

import { useCallback, useEffect, useState } from "react";
import { CheckCircle2 } from "lucide-react";
import { apiFetch } from "@/components/ui";
import { ConflictCard, SectionHeading, Surface, type ChannelKind, type ConflictStatus } from "@/components/ds";

interface Side {
  id: string;
  source: string;
  listing: string | null;
  platform: string | null;
  externalUid: string;
  startDate: string;
  endDate: string;
  status: string;
  summary: string | null;
}
interface Conflict {
  id: string;
  status: ConflictStatus;
  room: { id: string; name: string };
  overlapStart: string;
  overlapEnd: string;
  detectedAt: string;
  resolvedAt: string | null;
  note: string | null;
  a: Side;
  b: Side;
}

const channelOf = (source: string): ChannelKind =>
  source === "AIRBNB" ? "AIRBNB" : source === "BOOKING" ? "BOOKING" : "MANUAL";

export function ConflictsView() {
  const [rows, setRows] = useState<Conflict[]>([]);
  const [showAll, setShowAll] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const d = await apiFetch<{ conflicts: Conflict[] }>(`/api/conflicts?status=${showAll ? "all" : "open"}`);
      setRows(d.conflicts);
    } finally {
      setLoading(false);
    }
  }, [showAll]);

  useEffect(() => {
    void load();
  }, [load]);

  async function setStatus(id: string, status: "ACKNOWLEDGED" | "RESOLVED") {
    setBusy(id + status);
    try {
      await apiFetch(`/api/conflicts/${id}`, { method: "PATCH", body: JSON.stringify({ status }) });
      await load();
    } finally {
      setBusy(null);
    }
  }

  const open = rows.filter((c) => c.status !== "RESOLVED").length;

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-medium text-ink">Conflicts</h1>
          <p className="mt-1 max-w-xl text-sm text-ink-muted">
            Guest-vs-guest overlaps on the same physical room. Both reservations are always kept — resolve here after
            cancelling the losing one on its platform.
          </p>
        </div>
        <label className="flex cursor-pointer items-center gap-2 text-sm text-ink-muted">
          <input
            type="checkbox"
            checked={showAll}
            onChange={(e) => setShowAll(e.target.checked)}
            className="accent-pine"
          />
          Show resolved
        </label>
      </header>

      <SectionHeading
        title={showAll ? "All conflicts" : "Open conflicts"}
        hint={loading ? "Loading…" : `${rows.length} ${rows.length === 1 ? "incident" : "incidents"}${showAll ? "" : ` · ${open} ${open === 1 ? "needs" : "need"} action`}`}
      />

      {loading ? (
        <Surface className="p-4 text-sm text-ink-muted">Loading…</Surface>
      ) : rows.length === 0 ? (
        <Surface className="flex items-center gap-2.5 p-5 text-sm text-ink-muted">
          <CheckCircle2 className="h-4 w-4 text-sage" strokeWidth={2.25} />
          No {showAll ? "" : "open "}conflicts. Every room-night maps to a single stay.
        </Surface>
      ) : (
        <div className="space-y-4">
          {rows.map((c) => (
            <ConflictCard
              key={c.id}
              conflict={{
                id: c.id,
                roomName: c.room.name,
                overlapStart: c.overlapStart,
                overlapEnd: c.overlapEnd,
                detectedAt: relative(c.detectedAt),
                status: c.status,
                note: c.note,
                resolvedAt: c.resolvedAt,
                sideA: {
                  channel: channelOf(c.a.source),
                  label: c.a.listing ?? (c.a.source === "MANUAL" ? "Manual block" : "Reservation"),
                  dates: `${c.a.startDate} → ${c.a.endDate}`,
                  uid: c.a.externalUid,
                },
                sideB: {
                  channel: channelOf(c.b.source),
                  label: c.b.listing ?? (c.b.source === "MANUAL" ? "Manual block" : "Reservation"),
                  dates: `${c.b.startDate} → ${c.b.endDate}`,
                  uid: c.b.externalUid,
                },
              }}
              onAcknowledge={() => setStatus(c.id, "ACKNOWLEDGED")}
              acknowledging={busy === c.id + "ACKNOWLEDGED"}
              onResolve={() => setStatus(c.id, "RESOLVED")}
              resolving={busy === c.id + "RESOLVED"}
            />
          ))}
        </div>
      )}
    </div>
  );
}

function relative(iso: string): string {
  const s = Math.round((Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.round(s / 60)}m ago`;
  if (s < 86400) return `${Math.round(s / 3600)}h ago`;
  return `${Math.round(s / 86400)}d ago`;
}
