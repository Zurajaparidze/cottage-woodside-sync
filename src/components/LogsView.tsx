"use client";

import { useCallback, useEffect, useState } from "react";
import { Check, Copy, RefreshCw, X } from "lucide-react";
import { apiFetch, timeAgo } from "@/components/ui";
import { SectionHeading, StatusBadge, Surface, cn, type Tone } from "@/components/ds";

interface Run {
  id: string;
  trigger: string;
  status: string;
  startedAt: string;
  finishedAt: string | null;
  feedsAttempted: number;
  feedsSucceeded: number;
  changesDetected: number;
  conflictsDetected: number;
  feedsRegenerated: number;
}
interface Ev {
  id: string;
  syncRunId: string | null;
  listingId: string | null;
  roomId: string | null;
  level: "INFO" | "WARN" | "ERROR";
  type: string;
  message: string;
  createdAt: string;
}

const runTone = (s: string): Tone => (s === "FAILED" ? "critical" : s === "PARTIAL" ? "warning" : "healthy");
const levelTone = (l: string): Tone => (l === "ERROR" ? "critical" : l === "WARN" ? "warning" : "neutral");

export function LogsView() {
  const [runs, setRuns] = useState<Run[]>([]);
  const [events, setEvents] = useState<Ev[]>([]);
  const [nextBefore, setNextBefore] = useState<string | null>(null);
  const [runId, setRunId] = useState<string>("");
  const [level, setLevel] = useState<string>("");
  const [loading, setLoading] = useState(true);
  const [copied, setCopied] = useState(false);

  const load = useCallback(
    async (opts: { append?: boolean } = {}) => {
      setLoading(true);
      const qs = new URLSearchParams();
      if (runId) qs.set("runId", runId);
      if (level) qs.set("level", level);
      if (opts.append && nextBefore) qs.set("before", nextBefore);
      try {
        const d = await apiFetch<{ runs: Run[]; events: Ev[]; nextBefore: string | null }>(`/api/logs?${qs}`);
        setRuns(d.runs);
        setEvents((prev) => (opts.append ? [...prev, ...d.events] : d.events));
        setNextBefore(d.nextBefore);
      } finally {
        setLoading(false);
      }
    },
    [runId, level, nextBefore],
  );

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [runId, level]);

  async function copyEvents() {
    const text = events
      .map((e) => `${new Date(e.createdAt).toISOString()}  ${e.level.padEnd(5)}  ${e.type}  ${e.message}`)
      .join("\n");
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      /* clipboard unavailable */
    }
  }

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-medium text-ink">Sync Log</h1>
          <p className="mt-1 text-sm text-ink-muted">Every sync pass and the events it produced.</p>
        </div>
        <div className="flex items-center gap-2">
          <select
            className="rounded-xl border border-border bg-card px-2.5 py-2 text-sm text-ink outline-none focus:border-pine"
            value={level}
            onChange={(e) => setLevel(e.target.value)}
          >
            <option value="">All levels</option>
            <option value="INFO">Info</option>
            <option value="WARN">Warn</option>
            <option value="ERROR">Error</option>
          </select>
          <button
            onClick={() => load()}
            className="inline-flex items-center gap-1.5 rounded-xl border border-border bg-card px-3 py-2 text-xs font-semibold text-ink-muted transition-colors hover:text-ink"
          >
            <RefreshCw className={cn("h-3.5 w-3.5", loading && "animate-spin")} strokeWidth={2.25} />
            Refresh
          </button>
        </div>
      </header>

      {/* ── Recent runs ── */}
      <section>
        <SectionHeading title="Recent runs" hint="Tap a run to filter its events" />
        <Surface className="divide-y divide-border">
          {runs.length === 0 ? (
            <div className="p-5 text-sm text-ink-muted">No sync runs recorded yet.</div>
          ) : (
            runs.map((r) => {
              const active = runId === r.id;
              return (
                <button
                  key={r.id}
                  onClick={() => setRunId(active ? "" : r.id)}
                  className={cn(
                    "flex w-full flex-wrap items-center gap-x-3 gap-y-1.5 px-5 py-3 text-left transition-colors hover:bg-surface-sunken/60",
                    active && "bg-sage/10",
                  )}
                >
                  <StatusBadge tone={runTone(r.status)} size="sm">
                    {r.status}
                  </StatusBadge>
                  <span className="text-xs font-medium uppercase tracking-wide text-ink-subtle">{r.trigger}</span>
                  <span className="text-xs text-ink-muted">{timeAgo(r.startedAt)}</span>
                  <span className="ml-auto text-xs tabular-nums text-ink-muted">
                    {r.feedsSucceeded}/{r.feedsAttempted} feeds · {r.changesDetected} chg · {r.conflictsDetected} confl ·{" "}
                    {r.feedsRegenerated} rebuilt
                  </span>
                </button>
              );
            })
          )}
        </Surface>
      </section>

      {/* ── Events ── */}
      <section>
        <SectionHeading
          title="Events"
          hint={runId ? "Filtered to one run" : undefined}
          action={
            <div className="flex items-center gap-2">
              {runId ? (
                <button
                  onClick={() => setRunId("")}
                  className="inline-flex items-center gap-1 rounded-lg border border-border px-2 py-1 text-[11px] font-semibold text-ink-muted hover:text-ink"
                >
                  <X className="h-3 w-3" strokeWidth={2.5} /> Clear filter
                </button>
              ) : null}
              {events.length ? (
                <button
                  onClick={copyEvents}
                  className="inline-flex items-center gap-1 rounded-lg border border-border px-2 py-1 text-[11px] font-semibold text-ink-muted hover:text-ink"
                >
                  {copied ? <Check className="h-3 w-3 text-sage" strokeWidth={2.5} /> : <Copy className="h-3 w-3" strokeWidth={2.5} />}
                  {copied ? "Copied" : "Copy"}
                </button>
              ) : null}
            </div>
          }
        />
        <Surface className="overflow-hidden">
          {events.length === 0 && !loading ? (
            <div className="p-5 text-sm text-ink-muted">No events match.</div>
          ) : (
            <ul className="divide-y divide-border">
              {events.map((e) => (
                <li key={e.id} className="flex flex-wrap items-baseline gap-x-3 gap-y-1 px-5 py-2 font-mono text-[11px]">
                  <span className="shrink-0 text-ink-subtle tabular-nums">
                    {new Date(e.createdAt).toLocaleTimeString()}
                  </span>
                  <StatusBadge tone={levelTone(e.level)} size="sm">
                    {e.level}
                  </StatusBadge>
                  <span className="shrink-0 font-semibold text-pine">{e.type}</span>
                  <span className="min-w-0 break-words text-ink">{e.message}</span>
                </li>
              ))}
            </ul>
          )}
          {nextBefore ? (
            <div className="border-t border-border p-3 text-center">
              <button
                onClick={() => load({ append: true })}
                disabled={loading}
                className={cn(
                  "inline-flex items-center gap-1.5 rounded-xl border border-border px-3 py-2 text-xs font-semibold text-ink-muted transition-colors hover:text-ink",
                  loading && "opacity-60",
                )}
              >
                Load older
              </button>
            </div>
          ) : null}
        </Surface>
      </section>
    </div>
  );
}
