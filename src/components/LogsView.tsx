"use client";

import { useCallback, useEffect, useState } from "react";
import { apiFetch, Button, Card, CardHead, EmptyState, Pill, cn, timeAgo } from "@/components/ui";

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

const levelTone = (l: string) => (l === "ERROR" ? "crit" : l === "WARN" ? "warn" : "neutral");

export function LogsView() {
  const [runs, setRuns] = useState<Run[]>([]);
  const [events, setEvents] = useState<Ev[]>([]);
  const [nextBefore, setNextBefore] = useState<string | null>(null);
  const [runId, setRunId] = useState<string>("");
  const [level, setLevel] = useState<string>("");
  const [loading, setLoading] = useState(true);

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

  return (
    <div className="space-y-4">
      <header className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="font-display text-xl font-bold text-ink">Sync log</h1>
        <div className="flex items-center gap-2">
          <select
            className="rounded-lg border border-line bg-white px-2 py-1.5 text-sm"
            value={level}
            onChange={(e) => setLevel(e.target.value)}
          >
            <option value="">All levels</option>
            <option value="INFO">Info</option>
            <option value="WARN">Warn</option>
            <option value="ERROR">Error</option>
          </select>
          <Button onClick={() => load()}>Refresh</Button>
        </div>
      </header>

      <Card>
        <CardHead title="Recent runs" sub="Click a run to filter its events." />
        <div className="overflow-x-auto">
          <table className="w-full min-w-[640px] text-sm">
            <tbody className="divide-y divide-line">
              {runs.map((r) => (
                <tr
                  key={r.id}
                  className={cn("cursor-pointer hover:bg-[color:var(--snow)]", runId === r.id && "bg-pine/5")}
                  onClick={() => setRunId(runId === r.id ? "" : r.id)}
                >
                  <td className="px-4 py-2">
                    <Pill tone={r.status === "FAILED" ? "crit" : r.status === "PARTIAL" ? "warn" : "ok"}>{r.status}</Pill>
                  </td>
                  <td className="px-4 py-2 text-ink-muted">{r.trigger}</td>
                  <td className="px-4 py-2 text-ink-muted">{timeAgo(r.startedAt)}</td>
                  <td className="px-4 py-2 tabular text-ink-muted">
                    {r.feedsSucceeded}/{r.feedsAttempted} feeds · {r.changesDetected} chg · {r.conflictsDetected} confl ·{" "}
                    {r.feedsRegenerated} feeds rebuilt
                  </td>
                </tr>
              ))}
              {runs.length === 0 ? (
                <tr>
                  <td className="px-4 py-6 text-center text-sm text-ink-muted">No runs yet.</td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
      </Card>

      <Card>
        <CardHead
          title="Events"
          right={runId ? <Button onClick={() => setRunId("")}>clear run filter</Button> : undefined}
        />
        {events.length === 0 && !loading ? (
          <div className="p-4">
            <EmptyState>No events match.</EmptyState>
          </div>
        ) : (
          <ul className="divide-y divide-line font-mono text-xs">
            {events.map((e) => (
              <li key={e.id} className="flex gap-3 px-4 py-1.5">
                <span className="w-32 shrink-0 text-ink-muted">{new Date(e.createdAt).toLocaleTimeString()}</span>
                <span className="w-14 shrink-0">
                  <Pill tone={levelTone(e.level)}>{e.level}</Pill>
                </span>
                <span className="w-44 shrink-0 text-pine">{e.type}</span>
                <span className="text-ink">{e.message}</span>
              </li>
            ))}
          </ul>
        )}
        {nextBefore ? (
          <div className="border-t border-line p-3 text-center">
            <Button loading={loading} onClick={() => load({ append: true })}>
              Load older
            </Button>
          </div>
        ) : null}
      </Card>
    </div>
  );
}
