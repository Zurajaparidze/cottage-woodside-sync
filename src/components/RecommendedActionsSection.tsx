"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowDownRight, ArrowUpRight, Check, ChevronDown, Copy, Search } from "lucide-react";
import { SectionHeading, StatusBadge, Surface, cn, type Tone } from "@/components/ds";
import { apiFetch } from "@/components/ui";
import type { RevenueOverview, RevenueOverviewRecommendation } from "@/domain/revenue";

const KIND: Record<string, { tone: Tone; label: string; icon: typeof ArrowUpRight }> = {
  INCREASE_PRICE: { tone: "healthy", label: "Raise price", icon: ArrowUpRight },
  DECREASE_PRICE: { tone: "warning", label: "Reduce price", icon: ArrowDownRight },
  INVESTIGATE: { tone: "info", label: "Review", icon: Search },
  HOLD: { tone: "neutral", label: "Hold", icon: Search },
};
const CONF: Record<string, Tone> = { HIGH: "healthy", MEDIUM: "highlight", LOW: "neutral" };
const PLATFORM_LABEL: Record<string, string> = { AIRBNB: "Airbnb", BOOKING: "Booking.com" };

const fmtRange = (a: string, b: string) => {
  const s = new Date(`${a}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
  const eLast = new Date(Date.parse(`${b}T00:00:00Z`) - 86_400_000).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  });
  return s === eLast ? s : `${s} – ${eLast}`;
};

function RecRow({ rec, selected, onToggle }: {
  rec: RevenueOverviewRecommendation;
  selected: boolean;
  onToggle: () => void;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [instruction, setInstruction] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [status, setStatus] = useState(rec.status);
  const k = KIND[rec.kind] ?? KIND.HOLD!;
  const Icon = k.icon;

  async function act(action: "approve" | "dismiss" | "mark_applied") {
    setBusy(action);
    try {
      const r = await apiFetch<{ recommendation: { status: string }; instruction: string | null }>(
        `/api/recommendations/${rec.id}`,
        { method: "PATCH", body: JSON.stringify({ action }) },
      );
      setStatus(r.recommendation.status);
      if (r.instruction) setInstruction(r.instruction);
      if (action !== "approve") router.refresh();
    } catch (e) {
      alert(e instanceof Error ? e.message : "Failed");
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className={cn("border-b border-border px-4 py-3.5 last:border-b-0", status !== "PENDING" && "bg-surface-sunken/40")}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
        {status === "PENDING" ? (
          <input type="checkbox" checked={selected} onChange={onToggle} className="h-4 w-4 accent-pine" aria-label="select" />
        ) : (
          <StatusBadge tone={status === "DISMISSED" ? "neutral" : "healthy"} size="sm">
            {status === "APPLIED_EXTERNALLY" ? "Applied" : status[0] + status.slice(1).toLowerCase()}
          </StatusBadge>
        )}
        <StatusBadge tone={k.tone} size="sm" icon={Icon}>
          {k.label}
        </StatusBadge>
        <span className="font-medium text-ink">{rec.roomName ?? "Property-wide"}</span>
        <StatusBadge tone="neutral" size="sm">
          {rec.platform ? PLATFORM_LABEL[rec.platform] : "no price set"}
        </StatusBadge>
        <span className="text-sm text-ink-muted tabular-nums">{fmtRange(rec.stayDateStart, rec.stayDateEnd)}</span>
        <span className="text-sm text-ink-subtle tabular-nums">
          {rec.currentLabel} → <span className="font-medium text-ink">{rec.recommendedLabel}</span>
        </span>
        <StatusBadge tone={CONF[rec.confidence] ?? "neutral"} size="sm">
          {rec.confidence.toLowerCase()} · {rec.confidenceScore.toFixed(2)}
        </StatusBadge>
        <button
          onClick={() => setOpen((v) => !v)}
          className="ml-auto inline-flex items-center gap-1 text-xs font-semibold text-ink-muted hover:text-ink"
        >
          <ChevronDown className={cn("h-3.5 w-3.5 transition-transform", open && "rotate-180")} strokeWidth={2.5} />
          Evidence
        </button>
      </div>

      {open ? (
        <ul className="mt-2.5 space-y-1 rounded-xl bg-surface-sunken/60 p-3 text-xs text-ink-muted">
          {rec.reasons.map((r, i) => (
            <li key={i}>• {r}</li>
          ))}
          {rec.impactLabel ? (
            <li className="pt-1 text-ink-subtle">
              Rough impact: {rec.impactLabel}. {rec.impactDisclaimer}
            </li>
          ) : (
            <li className="pt-1 text-ink-subtle">{rec.impactDisclaimer}</li>
          )}
        </ul>
      ) : null}

      {status === "PENDING" ? (
        <div className="mt-2.5 flex gap-2">
          <button
            onClick={() => act("approve")}
            disabled={busy != null}
            className="inline-flex items-center gap-1.5 rounded-xl bg-pine px-3 py-1.5 text-xs font-semibold text-cream hover:bg-pine-hover disabled:opacity-50"
          >
            Approve
          </button>
          <button
            onClick={() => act("dismiss")}
            disabled={busy != null}
            className="inline-flex items-center gap-1.5 rounded-xl border border-border px-3 py-1.5 text-xs font-semibold text-ink-muted hover:text-ink disabled:opacity-50"
          >
            Dismiss
          </button>
        </div>
      ) : null}

      {status === "APPROVED" && instruction ? (
        <div className="mt-2.5 rounded-xl border border-sage/45 bg-sage/12 p-3">
          <div className="flex items-start justify-between gap-2">
            <p className="text-xs text-ink">{instruction}</p>
            <button
              onClick={() => {
                navigator.clipboard?.writeText(instruction);
                setCopied(true);
                setTimeout(() => setCopied(false), 1500);
              }}
              className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-border bg-card px-2 py-1 text-[11px] font-semibold text-ink-muted hover:text-ink"
            >
              {copied ? <Check className="h-3 w-3 text-sage" strokeWidth={2.5} /> : <Copy className="h-3 w-3" strokeWidth={2.5} />}
              {copied ? "Copied" : "Copy"}
            </button>
          </div>
          <button
            onClick={() => act("mark_applied")}
            disabled={busy != null}
            className="mt-2 inline-flex items-center gap-1.5 rounded-xl border border-pine/40 px-3 py-1.5 text-xs font-semibold text-pine hover:bg-pine/10 disabled:opacity-50"
          >
            Mark as applied
          </button>
        </div>
      ) : null}
    </div>
  );
}

/**
 * Overview "Recommended Actions" — a priority list of open recommendations,
 * rendered BELOW the Phase 1 analytics section (page.tsx composes the order;
 * nothing above is touched). Approve shows a copyable manual instruction — it
 * never claims a platform price was changed.
 */
export function RecommendedActionsSection({ data }: { data: RevenueOverview }) {
  const router = useRouter();
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const pending = data.recommendations.filter((r) => r.status === "PENDING");

  async function bulk(action: "approve" | "dismiss") {
    if (sel.size === 0) return;
    setBusy(true);
    try {
      await apiFetch("/api/recommendations/bulk", {
        method: "POST",
        body: JSON.stringify({ ids: [...sel], action }),
      });
      setSel(new Set());
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="mt-10 border-t border-border pt-8">
      <SectionHeading
        title="Recommended actions"
        hint={
          data.recommendations.length
            ? `${data.openCount} open · ordered by confidence · outbound sync is paused, so approvals produce a manual instruction`
            : "No open recommendations right now"
        }
        action={
          sel.size > 0 ? (
            <div className="flex gap-2">
              <button
                onClick={() => bulk("approve")}
                disabled={busy}
                className="rounded-xl bg-pine px-3 py-1.5 text-xs font-semibold text-cream hover:bg-pine-hover disabled:opacity-50"
              >
                Approve {sel.size}
              </button>
              <button
                onClick={() => bulk("dismiss")}
                disabled={busy}
                className="rounded-xl border border-border px-3 py-1.5 text-xs font-semibold text-ink-muted hover:text-ink disabled:opacity-50"
              >
                Dismiss {sel.size}
              </button>
            </div>
          ) : null
        }
      />

      {data.recommendations.length === 0 ? (
        <Surface className="p-5 text-sm text-ink-muted">
          Nothing to review. The engine ran{data.lastGeneratedAtIso ? "" : " — but has not produced any recommendation yet"};
          it re-checks nightly.
        </Surface>
      ) : (
        <Surface className="overflow-hidden">
          {pending.length > 1 ? (
            <label className="flex items-center gap-2 border-b border-border bg-surface-sunken/50 px-4 py-2 text-xs font-semibold text-ink-muted">
              <input
                type="checkbox"
                className="h-4 w-4 accent-pine"
                checked={sel.size === pending.length}
                onChange={(e) => setSel(e.target.checked ? new Set(pending.map((r) => r.id)) : new Set())}
              />
              Select all pending
            </label>
          ) : null}
          {data.recommendations.map((rec) => (
            <RecRow
              key={rec.id}
              rec={rec}
              selected={sel.has(rec.id)}
              onToggle={() =>
                setSel((prev) => {
                  const n = new Set(prev);
                  if (n.has(rec.id)) n.delete(rec.id);
                  else n.add(rec.id);
                  return n;
                })
              }
            />
          ))}
        </Surface>
      )}

      <p className="mt-3 text-xs text-ink-subtle">
        Not yet available:{" "}
        {data.deferred.map((d) => d.detector.replace(/_/g, " ")).join(", ")} — {data.deferred[0]?.reason}
      </p>
    </section>
  );
}
