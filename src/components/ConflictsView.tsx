"use client";

import { useCallback, useEffect, useState } from "react";
import { apiFetch, Button, Card, EmptyState, Pill, cn } from "@/components/ui";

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
  status: "OPEN" | "ACKNOWLEDGED" | "RESOLVED";
  room: { id: string; name: string };
  overlapStart: string;
  overlapEnd: string;
  detectedAt: string;
  resolvedAt: string | null;
  note: string | null;
  a: Side;
  b: Side;
}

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

  return (
    <div className="space-y-4">
      <header className="flex items-center justify-between">
        <div>
          <h1 className="font-display text-xl font-bold text-ink">Conflicts</h1>
          <p className="mt-0.5 text-sm text-ink-muted">
            Guest-vs-guest overlaps on the same room. Both reservations are kept — resolve after cancelling one on the
            platform.
          </p>
        </div>
        <label className="flex items-center gap-2 text-sm text-ink-muted">
          <input type="checkbox" checked={showAll} onChange={(e) => setShowAll(e.target.checked)} />
          show resolved
        </label>
      </header>

      {loading ? (
        <p className="text-sm text-ink-muted">Loading…</p>
      ) : rows.length === 0 ? (
        <EmptyState>No {showAll ? "" : "open "}conflicts.</EmptyState>
      ) : (
        rows.map((c) => (
          <Card key={c.id} className="p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Pill tone={c.status === "OPEN" ? "crit" : c.status === "ACKNOWLEDGED" ? "warn" : "ok"}>{c.status}</Pill>
                <span className="font-display text-sm font-bold text-ink">{c.room.name}</span>
                <span className="text-sm text-ink-muted tabular">
                  overlap {c.overlapStart} → {c.overlapEnd}
                </span>
              </div>
              {c.status !== "RESOLVED" ? (
                <div className="flex gap-2">
                  {c.status === "OPEN" ? (
                    <Button loading={busy === c.id + "ACKNOWLEDGED"} onClick={() => setStatus(c.id, "ACKNOWLEDGED")}>
                      Acknowledge
                    </Button>
                  ) : null}
                  <Button
                    variant="primary"
                    loading={busy === c.id + "RESOLVED"}
                    onClick={() => setStatus(c.id, "RESOLVED")}
                  >
                    Mark resolved
                  </Button>
                </div>
              ) : null}
            </div>

            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              {[c.a, c.b].map((s, i) => (
                <div key={s.id} className={cn("rounded-lg border border-line p-3 text-sm", i === 0 ? "" : "")}>
                  <div className="flex items-center gap-2">
                    <Pill tone={s.source === "AIRBNB" ? "AIRBNB" : s.source === "BOOKING" ? "BOOKING" : "MANUAL"}>
                      {s.source}
                    </Pill>
                    <span className="font-medium text-ink">{s.listing ?? "—"}</span>
                  </div>
                  <div className="mt-1.5 tabular text-ink-muted">
                    {s.startDate} → {s.endDate} · {s.status}
                  </div>
                  <div className="mt-1 break-all font-mono text-xs text-ink-muted">{s.externalUid}</div>
                </div>
              ))}
            </div>
            {c.note ? <p className="mt-2 text-xs text-ink-muted">Note: {c.note}</p> : null}
          </Card>
        ))
      )}
    </div>
  );
}
