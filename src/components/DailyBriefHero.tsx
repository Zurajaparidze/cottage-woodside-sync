"use client";

import { AlertTriangle, Sparkles } from "lucide-react";
import { StatusBadge } from "@/components/ds";
import type { LatestBrief } from "@/domain/brief";

const STATUS_LABEL: Record<string, { tone: "healthy" | "warning" | "neutral"; label: string }> = {
  OK: { tone: "healthy", label: "AI brief" },
  FALLBACK: { tone: "warning", label: "AI brief — validation failed, showing fallback" },
  SKIPPED: { tone: "neutral", label: "Auto summary (no AI key configured)" },
};

/**
 * "Today's Revenue Brief" hero — leads the Overview page. Its content is either
 * AI-generated and evidence-validated, or a deterministic fallback. Nothing
 * unverified is ever shown. The outbound-paused operational fact is surfaced
 * first, ahead of any revenue point.
 */
export function DailyBriefHero({ data }: { data: LatestBrief | null }) {
  if (!data) {
    return (
      <section className="rounded-3xl border border-border bg-card p-6 shadow-ambient sm:p-8">
        <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-ink-subtle">Today&apos;s Revenue Brief</p>
        <h2 className="mt-2 font-display text-[22px] font-medium leading-tight text-ink">Brief not generated yet</h2>
        <p className="mt-2 text-sm text-ink-muted">
          The daily job builds this after the nightly snapshot (03:30 Asia/Tbilisi). It will appear here on the next run.
        </p>
      </section>
    );
  }

  const badge = STATUS_LABEL[data.status] ?? STATUS_LABEL.SKIPPED!;

  return (
    <section className="rounded-3xl border border-border bg-card p-6 shadow-ambient-lg sm:p-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="inline-flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.16em] text-ink-subtle">
          <Sparkles className="h-3.5 w-3.5 text-ochre" strokeWidth={2.25} />
          Today&apos;s Revenue Brief
        </p>
        <StatusBadge tone={badge.tone} size="sm" dot>
          {badge.label}
        </StatusBadge>
      </div>

      {/* outbound-paused notice — always first, ahead of revenue */}
      <div className="mt-4 flex items-start gap-2.5 rounded-2xl border border-terracotta/30 bg-terracotta/10 px-4 py-2.5 text-[13px] text-terracotta">
        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={2.25} />
        <span>{data.outboundPausedNotice}</span>
      </div>

      <h2 className="mt-4 font-display text-[24px] font-medium leading-[1.15] text-ink sm:text-[28px]">{data.headline}</h2>

      {data.topActions.length > 0 ? (
        <ol className="mt-4 space-y-1.5">
          {data.topActions.map((a, i) => (
            <li key={i} className="flex gap-2.5 text-sm text-ink">
              <span className="mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-full bg-pine text-[11px] font-semibold text-cream tabular-nums">
                {i + 1}
              </span>
              <span>{a.text}</span>
            </li>
          ))}
        </ol>
      ) : null}

      <p className="mt-4 text-sm text-ink-muted">{data.opportunitySummary}</p>

      <p className="mt-3 text-xs text-ink-subtle">
        {data.freshnessNote}
        {data.model ? ` · ${data.model}` : ""}
        {data.status === "FALLBACK" && data.validationError ? (
          <span className="text-terracotta"> · AI output rejected: {data.validationError}</span>
        ) : null}
      </p>
    </section>
  );
}
