"use client";

/**
 * Cottage Woodside design system — reusable primitives.
 * Modern boutique hospitality: charcoal-pine dark surfaces, deep moss blocks,
 * warm linen ground, editorial Fraunces display, Inter for UI/data.
 * Every page composes these; no bespoke card/badge markup per page.
 *
 * TEXT-ON-BACKGROUND RULE (applies everywhere, Phases 2–5 included):
 *   charcoal / pine / moss  block background  → always `text-cream` (+ cream-muted / cream-subtle)
 *   linen / card             surface          → always `text-ink`  (+ ink-muted / ink-subtle)
 *   `sage` (#8F9C7E) is an ACCENT ONLY — dividers, dots, hover borders, and
 *   low-opacity tint fills behind dark ink. It is never a solid, text-bearing background.
 */
import type { ComponentType, ReactNode } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  ArrowRight,
  ArrowUpRight,
  CalendarClock,
  CheckCircle2,
  ChevronRight,
  Info,
  Lock,
  type LucideIcon,
  XCircle,
} from "lucide-react";

export function cn(...parts: Array<string | false | null | undefined>): string {
  return parts.filter(Boolean).join(" ");
}

/* ─────────────────────────── Surface (card) ─────────────────────────── */

export function Surface({
  as: Tag = "div",
  className,
  children,
  interactive,
}: {
  as?: "div" | "section" | "article";
  className?: string;
  children: ReactNode;
  interactive?: boolean;
}) {
  return (
    <Tag
      className={cn(
        "rounded-2xl border border-border bg-card shadow-ambient",
        interactive && "transition-colors hover:border-sage",
        className,
      )}
    >
      {children}
    </Tag>
  );
}

export function SectionHeading({
  title,
  hint,
  action,
}: {
  title: ReactNode;
  hint?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="mb-4 flex items-end justify-between gap-4">
      <div>
        <h2 className="font-display text-xl font-medium tracking-tight text-ink">{title}</h2>
        {hint ? <p className="mt-1 text-sm text-ink-muted">{hint}</p> : null}
      </div>
      {action}
    </div>
  );
}

/* ─────────────────────────── Brief (cover section) ─────────────────────────── */

export function Brief({
  eyebrow,
  title,
  stats,
  tone = "pine",
  action,
}: {
  eyebrow?: ReactNode;
  title: ReactNode;
  stats?: { label: ReactNode; value: ReactNode }[];
  /** pine / moss / charcoal — all carry cream text. */
  tone?: "pine" | "moss" | "charcoal";
  action?: ReactNode;
}) {
  // Every dark/green block background uses cream text — never dark ink.
  const bg = tone === "moss" ? "bg-moss" : tone === "charcoal" ? "bg-charcoal" : "bg-pine";
  const t = { bg: `${bg} text-cream`, faint: "text-cream-muted", rule: "border-cream/15" };
  return (
    <section className={cn("rounded-3xl px-6 py-7 shadow-ambient-lg sm:px-9 sm:py-9", t.bg)}>
      {eyebrow ? (
        <div className={cn("text-[11px] font-semibold uppercase tracking-[0.16em]", t.faint)}>{eyebrow}</div>
      ) : null}
      <h1 className="mt-3 max-w-2xl font-display text-[26px] font-medium leading-[1.14] sm:text-[34px]">{title}</h1>
      {stats?.length ? (
        <dl className={cn("mt-7 flex flex-wrap gap-x-10 gap-y-5 border-t pt-5", t.rule)}>
          {stats.map((s, i) => (
            <div key={i}>
              <dd className="font-display text-[28px] font-medium leading-none tabular-nums">{s.value}</dd>
              <dt className={cn("mt-2 text-[11px] font-medium uppercase tracking-[0.12em]", t.faint)}>{s.label}</dt>
            </div>
          ))}
        </dl>
      ) : null}
      {action ? <div className="mt-6">{action}</div> : null}
    </section>
  );
}

/* ─────────────────────────── tones ─────────────────────────── */

export type Tone = "healthy" | "warning" | "critical" | "highlight" | "neutral" | "info" | "roadmap";

const TONE: Record<Tone, { text: string; bg: string; border: string; dot: string; icon: LucideIcon }> = {
  healthy: { text: "text-pine", bg: "bg-sage/22", border: "border-sage/45", dot: "bg-sage", icon: CheckCircle2 },
  warning: {
    text: "text-terracotta",
    bg: "bg-terracotta/12",
    border: "border-terracotta/35",
    dot: "bg-terracotta",
    icon: AlertTriangle,
  },
  critical: { text: "text-danger", bg: "bg-danger/12", border: "border-danger/35", dot: "bg-danger", icon: XCircle },
  highlight: { text: "text-ochre", bg: "bg-ochre/14", border: "border-ochre/40", dot: "bg-ochre", icon: Info },
  neutral: { text: "text-ink-muted", bg: "bg-surface-sunken", border: "border-border", dot: "bg-ink-subtle", icon: Info },
  info: {
    text: "text-channel-booking",
    bg: "bg-channel-booking/12",
    border: "border-channel-booking/25",
    dot: "bg-channel-booking",
    icon: Info,
  },
  roadmap: {
    text: "text-ink-subtle",
    bg: "bg-surface-sunken",
    border: "border-dashed border-border",
    dot: "bg-ink-subtle",
    icon: CalendarClock,
  },
};

/* ─────────────────────────── StatusBadge ─────────────────────────── */

export function StatusBadge({
  tone = "neutral",
  children,
  dot = false,
  icon: IconOverride,
  size = "sm",
}: {
  tone?: Tone;
  children: ReactNode;
  dot?: boolean;
  icon?: LucideIcon | false;
  size?: "sm" | "md";
}) {
  const t = TONE[tone];
  const Icon = IconOverride === false ? null : (IconOverride ?? (dot ? null : t.icon));
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full border font-medium",
        t.text,
        t.bg,
        t.border,
        size === "sm" ? "px-2.5 py-0.5 text-[11px]" : "px-3 py-1 text-xs",
      )}
    >
      {dot ? <span className={cn("h-1.5 w-1.5 rounded-full", t.dot)} /> : null}
      {Icon ? <Icon className={size === "sm" ? "h-3 w-3" : "h-3.5 w-3.5"} strokeWidth={2.25} /> : null}
      {children}
    </span>
  );
}

/* ─────────────────────────── MetricCard ─────────────────────────── */

export function MetricCard({
  label,
  value,
  sub,
  icon: Icon,
  tone = "neutral",
  href,
  emphasize = false,
}: {
  label: string;
  value: ReactNode;
  sub?: ReactNode;
  icon?: LucideIcon;
  tone?: Tone;
  href?: string;
  /** draw the value in the tone colour (e.g. conflicts > 0) */
  emphasize?: boolean;
}) {
  const t = TONE[tone];
  const body = (
    <>
      <div className="flex items-start justify-between">
        <span className="text-[11px] font-semibold uppercase tracking-[0.12em] text-ink-subtle">{label}</span>
        {Icon ? (
          <span className={cn("grid h-8 w-8 place-items-center rounded-xl", t.bg, t.text)}>
            <Icon className="h-4 w-4" strokeWidth={2} />
          </span>
        ) : null}
      </div>
      <div
        className={cn(
          "mt-4 font-display text-[40px] font-medium leading-[0.95] tabular-nums sm:text-[44px]",
          emphasize ? t.text : "text-ink",
        )}
      >
        {value}
      </div>
      {sub ? <div className="mt-2 text-[13px] text-ink-muted">{sub}</div> : null}
    </>
  );
  const cls = "block rounded-2xl border border-border bg-card p-5 shadow-ambient";
  return href ? (
    <Link href={href} className={cn(cls, "transition-colors hover:border-sage")}>
      {body}
    </Link>
  ) : (
    <div className={cls}>{body}</div>
  );
}

/* ─────────────────────────── AlertCard ─────────────────────────── */

export function AlertCard({
  tone,
  title,
  what,
  why,
  action,
  icon: IconOverride,
}: {
  tone: Extract<Tone, "warning" | "critical" | "info" | "highlight">;
  title: ReactNode;
  /** what happened */
  what: ReactNode;
  /** why it matters */
  why?: ReactNode;
  /** one-click action */
  action?: { label: string; href?: string; onClick?: () => void; loading?: boolean };
  icon?: LucideIcon;
}) {
  const t = TONE[tone];
  const Icon = IconOverride ?? t.icon;
  const bar =
    tone === "critical" ? "bg-danger" : tone === "warning" ? "bg-terracotta" : tone === "highlight" ? "bg-ochre" : "bg-channel-booking";
  return (
    <div className="flex overflow-hidden rounded-2xl border border-border bg-card shadow-ambient">
      <span className={cn("w-1 shrink-0", bar)} />
      <div className="flex flex-1 gap-3.5 p-5">
        <span className={cn("mt-0.5 grid h-9 w-9 shrink-0 place-items-center rounded-xl", t.bg, t.text)}>
          <Icon className="h-[18px] w-[18px]" strokeWidth={2.25} />
        </span>
        <div className="min-w-0 flex-1">
          <div className="font-display text-[17px] font-medium text-ink">{title}</div>
          <p className="mt-1.5 text-sm text-ink-muted">{what}</p>
          {why ? (
            <p className="mt-1.5 text-xs text-ink-subtle">
              <span className="font-semibold uppercase tracking-wide">Why it matters</span> — {why}
            </p>
          ) : null}
          {action ? (
            <div className="mt-3.5">
              <ActionButton tone={tone} {...action} />
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}

function ActionButton({
  label,
  href,
  onClick,
  loading,
  tone,
}: {
  label: string;
  href?: string;
  onClick?: () => void;
  loading?: boolean;
  tone: Tone;
}) {
  const t = TONE[tone];
  const cls = cn(
    "inline-flex items-center gap-1.5 rounded-xl border px-3.5 py-2 text-xs font-semibold transition-colors",
    t.text,
    t.border,
    "hover:bg-surface-sunken",
    loading && "opacity-60",
  );
  if (href) {
    return (
      <Link href={href} className={cls}>
        {label}
        <ArrowRight className="h-3.5 w-3.5" strokeWidth={2.5} />
      </Link>
    );
  }
  return (
    <button type="button" onClick={onClick} disabled={loading} className={cls}>
      {label}
      <ArrowRight className="h-3.5 w-3.5" strokeWidth={2.5} />
    </button>
  );
}

/* ─────────────────────────── ConflictCard ─────────────────────────── */

export type ConflictStatus = "OPEN" | "ACKNOWLEDGED" | "RESOLVED";

export interface ConflictSideLike {
  channel: ChannelKind;
  label: string;
  dates: string;
  uid?: string;
}
export interface ConflictLike {
  id: string;
  roomName: string;
  overlapStart: string;
  overlapEnd: string;
  sideA: ConflictSideLike;
  sideB: ConflictSideLike;
  detectedAt?: string;
  status?: ConflictStatus;
  note?: string | null;
  resolvedAt?: string | null;
}

const CONFLICT_BADGE: Record<ConflictStatus, { tone: Tone; label: string }> = {
  OPEN: { tone: "critical", label: "Open" },
  ACKNOWLEDGED: { tone: "warning", label: "Acknowledged" },
  RESOLVED: { tone: "healthy", label: "Resolved" },
};

export function ConflictCard({
  conflict,
  onResolve,
  onAcknowledge,
  resolving,
  acknowledging,
}: {
  conflict: ConflictLike;
  onResolve?: (id: string) => void;
  onAcknowledge?: (id: string) => void;
  resolving?: boolean;
  acknowledging?: boolean;
}) {
  const status = conflict.status ?? "OPEN";
  const badge = CONFLICT_BADGE[status];
  const resolved = status === "RESOLVED";
  return (
    <div
      className={cn(
        "overflow-hidden rounded-2xl border bg-card shadow-ambient",
        resolved ? "border-border" : "border-danger/35",
      )}
    >
      <div className="flex items-center justify-between gap-3 border-b border-border px-5 py-3.5">
        <div className="flex items-center gap-2.5">
          <span
            className={cn(
              "grid h-8 w-8 place-items-center rounded-xl",
              resolved ? "bg-sage/22 text-pine" : "bg-danger/12 text-danger",
            )}
          >
            {resolved ? <CheckCircle2 className="h-4 w-4" strokeWidth={2.25} /> : <XCircle className="h-4 w-4" strokeWidth={2.25} />}
          </span>
          <div>
            <div className="font-display text-[17px] font-medium text-ink">Double booking — {conflict.roomName}</div>
            <div className="text-xs text-ink-subtle tabular-nums">
              Overlap {conflict.overlapStart} → {conflict.overlapEnd}
              {conflict.detectedAt ? ` · detected ${conflict.detectedAt}` : ""}
            </div>
          </div>
        </div>
        <StatusBadge tone={badge.tone} size="sm">
          {badge.label}
        </StatusBadge>
      </div>
      <div className="grid gap-3 p-5 sm:grid-cols-2">
        {[conflict.sideA, conflict.sideB].map((s, i) => (
          <div key={i} className="rounded-xl border border-border bg-surface-sunken p-3.5">
            <ChannelBadge channel={s.channel} />
            <div className="mt-2 text-sm font-medium text-ink">{s.label}</div>
            <div className="text-xs text-ink-muted tabular-nums">{s.dates}</div>
            {s.uid ? <div className="mt-1 break-all font-mono text-[10px] text-ink-subtle">{s.uid}</div> : null}
          </div>
        ))}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border px-5 py-3">
        <span className="text-xs text-ink-subtle">
          {resolved
            ? "Both stays were kept. Marked resolved — cancel the losing reservation on its platform if you haven't."
            : "Both stays were kept. Risk — one guest is turned away unless this is resolved."}
        </span>
        <div className="flex shrink-0 gap-2">
          {onAcknowledge && status === "OPEN" ? (
            <button
              type="button"
              onClick={() => onAcknowledge(conflict.id)}
              disabled={acknowledging}
              className={cn(
                "inline-flex items-center gap-1.5 rounded-xl border border-border px-3 py-2 text-xs font-semibold text-ink-muted transition-colors hover:bg-surface-sunken",
                acknowledging && "opacity-60",
              )}
            >
              Acknowledge
            </button>
          ) : null}
          {onResolve && !resolved ? (
            <button
              type="button"
              onClick={() => onResolve(conflict.id)}
              disabled={resolving}
              className={cn(
                "inline-flex items-center gap-1.5 rounded-xl bg-pine px-3.5 py-2 text-xs font-semibold text-cream transition-colors hover:bg-pine-hover",
                resolving && "opacity-60",
              )}
            >
              Resolve
              <ChevronRight className="h-3.5 w-3.5" strokeWidth={2.5} />
            </button>
          ) : null}
        </div>
      </div>
      {conflict.note ? (
        <div className="border-t border-border bg-surface-sunken/60 px-5 py-2.5 text-xs text-ink-muted">
          Note — {conflict.note}
        </div>
      ) : null}
    </div>
  );
}

/* ─────────────────────────── ChannelBadge ─────────────────────────── */

export type ChannelKind = "AIRBNB" | "BOOKING" | "MANUAL";

const CHANNEL: Record<ChannelKind, { label: string; text: string; bg: string; ring: string; dot: string }> = {
  AIRBNB: {
    label: "Airbnb",
    text: "text-channel-airbnb",
    bg: "bg-channel-airbnb/10",
    ring: "ring-channel-airbnb/25",
    dot: "bg-channel-airbnb",
  },
  BOOKING: {
    label: "Booking.com",
    text: "text-channel-booking",
    bg: "bg-channel-booking/10",
    ring: "ring-channel-booking/25",
    dot: "bg-channel-booking",
  },
  MANUAL: {
    label: "Manual",
    text: "text-channel-manual",
    bg: "bg-channel-manual/10",
    ring: "ring-channel-manual/25",
    dot: "bg-channel-manual",
  },
};

export function ChannelBadge({ channel, size = "sm" }: { channel: ChannelKind; size?: "sm" | "md" }) {
  const c = CHANNEL[channel];
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full font-semibold ring-1 ring-inset",
        c.text,
        c.bg,
        c.ring,
        size === "sm" ? "px-2 py-0.5 text-[10px]" : "px-2.5 py-1 text-xs",
      )}
    >
      <span className={cn("h-1.5 w-1.5 rounded-full", c.dot)} />
      {c.label}
    </span>
  );
}

/* ─────────────────────────── SyncStatusIndicator ─────────────────────────── */

export function SyncStatusIndicator({
  status,
  issues = 0,
  className,
  compact = false,
}: {
  status: "healthy" | "degraded" | "error";
  issues?: number;
  /** label colour — defaults to muted ink; pass a cream class on dark surfaces */
  className?: string;
  /** dot only (no label) — for tight headers / mobile */
  compact?: boolean;
}) {
  const map = {
    healthy: { dot: "bg-sage", ring: "bg-sage", label: "All systems healthy" },
    degraded: { dot: "bg-ochre", ring: "bg-ochre", label: `${issues} feed${issues === 1 ? "" : "s"} degraded` },
    error: {
      dot: "bg-danger",
      ring: "bg-danger",
      label: issues === 1 ? "1 issue needs attention" : `${issues} issues need attention`,
    },
  }[status];
  return (
    <span
      className={cn("inline-flex items-center gap-2 text-xs font-medium", className ?? "text-ink-muted")}
      aria-label={compact ? map.label : undefined}
      title={compact ? map.label : undefined}
    >
      <span className="relative grid h-2.5 w-2.5 place-items-center">
        {status !== "healthy" ? (
          <span className={cn("absolute h-2.5 w-2.5 rounded-full opacity-70 animate-pulse-ring", map.ring)} />
        ) : null}
        <span className={cn("h-2.5 w-2.5 rounded-full", map.dot)} />
      </span>
      {compact ? null : map.label}
    </span>
  );
}

/* ─────────────────────────── RoomCard ─────────────────────────── */

export type DayState = "free" | "reserved" | "blocked";

export function OccupancyBar({ days, className }: { days: DayState[]; className?: string }) {
  const color: Record<DayState, string> = {
    free: "bg-border",
    reserved: "bg-pine",
    blocked: "bg-ochre/80",
  };
  return (
    <div className={cn("flex h-9 items-end gap-[2px]", className)} aria-hidden>
      {days.map((d, i) => (
        <span key={i} className={cn("flex-1 rounded-[1px]", color[d], d === "free" ? "h-2" : "h-full")} />
      ))}
    </div>
  );
}

export function RoomCard({
  name,
  days,
  channels,
  href,
}: {
  name: string;
  days: DayState[];
  channels: ChannelKind[];
  href: string;
}) {
  const reserved = days.filter((d) => d === "reserved").length;
  const pct = days.length ? Math.round((reserved / days.length) * 100) : 0;
  return (
    <Link
      href={href}
      className="group block rounded-2xl border border-border bg-card p-5 shadow-ambient transition-colors hover:border-sage"
    >
      <div className="flex items-start justify-between gap-2">
        <div className="font-display text-[15px] font-medium text-ink">{name}</div>
        <ArrowUpRight className="h-4 w-4 shrink-0 text-ink-subtle transition-colors group-hover:text-pine" strokeWidth={2} />
      </div>
      <div className="mt-3 flex items-baseline gap-2">
        <span className="font-display text-[32px] font-medium leading-none text-ink tabular-nums">{pct}%</span>
        <span className="text-xs text-ink-subtle">occupied · next {days.length}d</span>
      </div>
      <OccupancyBar days={days} className="mt-3.5" />
      <div className="mt-3.5 flex flex-wrap gap-1.5">
        {channels.length ? (
          channels.map((c) => <ChannelBadge key={c} channel={c} />)
        ) : (
          <span className="text-[11px] text-ink-subtle">No channels mapped</span>
        )}
      </div>
    </Link>
  );
}

/* ─────────────────────────── RoadmapCard ───────────────────────────
   A deliberately non-authoritative placeholder for a feature with no data
   source yet: dashed border, faded fill, all-muted text, a "Not yet
   connected" badge, and a "Coming soon" chip. Never renders numbers. */

export function RoadmapCard({
  title,
  icon: Icon,
  description,
  willShow,
}: {
  title: string;
  icon: LucideIcon;
  description: string;
  /** example signal types this will eventually surface — plain text, never values */
  willShow?: string[];
}) {
  return (
    <div className="rounded-2xl border border-dashed border-border bg-surface-sunken/50 p-5">
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <span className="grid h-9 w-9 place-items-center rounded-xl border border-dashed border-border text-ink-subtle">
            <Icon className="h-4 w-4" strokeWidth={2} />
          </span>
          <div className="font-display text-[15px] font-medium text-ink-subtle">{title}</div>
        </div>
        <StatusBadge tone="roadmap">Roadmap</StatusBadge>
      </div>
      <p className="mt-3.5 text-sm text-ink-subtle">{description}</p>
      {willShow?.length ? (
        <ul className="mt-3 space-y-1.5">
          {willShow.map((s) => (
            <li key={s} className="flex items-start gap-2 text-xs text-ink-subtle">
              <span className="mt-[6px] h-1 w-1 shrink-0 rounded-full bg-ink-subtle/60" />
              {s}
            </li>
          ))}
        </ul>
      ) : null}
      <div className="mt-4 inline-flex items-center gap-1.5 rounded-lg border border-dashed border-border px-2.5 py-1 text-[11px] font-medium uppercase tracking-[0.08em] text-ink-subtle">
        <Lock className="h-3 w-3" strokeWidth={2.25} />
        Coming soon
      </div>
    </div>
  );
}

/* re-export the icon type for consumers */
export type { LucideIcon, ComponentType };
