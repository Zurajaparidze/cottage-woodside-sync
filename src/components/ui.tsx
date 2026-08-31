"use client";

import type { ButtonHTMLAttributes, ReactNode } from "react";

export function cn(...parts: Array<string | false | null | undefined>): string {
  return parts.filter(Boolean).join(" ");
}

export function Card({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div className={cn("rounded-xl border border-line bg-white shadow-[0_1px_2px_rgba(20,40,34,0.04)]", className)}>
      {children}
    </div>
  );
}

export function CardHead({ title, sub, right }: { title: ReactNode; sub?: ReactNode; right?: ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-3 border-b border-line px-4 py-3">
      <div>
        <div className="font-display text-sm font-bold text-ink">{title}</div>
        {sub ? <div className="mt-0.5 text-xs text-ink-muted">{sub}</div> : null}
      </div>
      {right}
    </div>
  );
}

type HealthLike = "ok" | "warn" | "error" | string;
const pillTone: Record<string, string> = {
  ok: "text-ok border-ok/40 bg-ok/10",
  warn: "text-warn border-warn/40 bg-warn/10",
  error: "text-crit border-crit/40 bg-crit/10",
  crit: "text-crit border-crit/40 bg-crit/10",
  neutral: "text-ink-muted border-line bg-[color:var(--snow)]",
  pine: "text-pine border-pine/40 bg-pine/10",
  AIRBNB: "text-airbnb border-airbnb/40 bg-airbnb/10",
  BOOKING: "text-booking border-booking/40 bg-booking/10",
  MANUAL: "text-manual border-manual/40 bg-manual/10",
};

export function Pill({ tone = "neutral", children }: { tone?: HealthLike; children: ReactNode }) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-full border px-2 py-0.5 font-mono text-[11px] font-medium",
        pillTone[tone] ?? pillTone.neutral,
      )}
    >
      {children}
    </span>
  );
}

export function Dot({ tone }: { tone: HealthLike }) {
  const c = tone === "ok" ? "bg-ok" : tone === "warn" ? "bg-warn" : tone === "error" || tone === "crit" ? "bg-crit" : "bg-ink-muted";
  return <span className={cn("inline-block h-2 w-2 rounded-full", c)} />;
}

type BtnProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: "primary" | "ghost" | "danger";
  size?: "sm" | "md";
  loading?: boolean;
};

export function Button({ variant = "ghost", size = "sm", loading, className, children, disabled, ...rest }: BtnProps) {
  const base = "inline-flex items-center justify-center gap-1.5 rounded-lg border font-medium transition disabled:opacity-50 disabled:cursor-not-allowed";
  const sizes = size === "sm" ? "px-2.5 py-1.5 text-xs" : "px-3.5 py-2 text-sm";
  const variants =
    variant === "primary"
      ? "border-pine bg-pine text-white hover:bg-pine-bright"
      : variant === "danger"
        ? "border-crit/40 bg-crit/10 text-crit hover:bg-crit/20"
        : "border-line bg-white text-ink hover:border-ink-muted";
  return (
    <button className={cn(base, sizes, variants, className)} disabled={disabled ?? loading} {...rest}>
      {loading ? <Spinner /> : null}
      {children}
    </button>
  );
}

export function Spinner() {
  return (
    <span className="inline-block h-3 w-3 animate-spin rounded-full border-2 border-current border-t-transparent" aria-hidden />
  );
}

export function Field({
  label,
  hint,
  children,
  as = "label",
}: {
  label: ReactNode;
  hint?: ReactNode;
  children: ReactNode;
  /** use "div" for groups of controls (e.g. chip pickers) — a <label> would
   *  absorb every child button's text into its accessible name */
  as?: "label" | "div";
}) {
  const Tag = as;
  return (
    <Tag className="block">
      <span className="mb-1 block text-xs font-semibold uppercase tracking-wide text-ink-muted">{label}</span>
      {children}
      {hint ? <span className="mt-1 block text-xs text-ink-muted">{hint}</span> : null}
    </Tag>
  );
}

export const inputCls =
  "w-full rounded-lg border border-line bg-white px-2.5 py-1.5 text-sm text-ink outline-none focus:border-pine";

export function EmptyState({ children }: { children: ReactNode }) {
  return <div className="rounded-lg border border-dashed border-line px-4 py-8 text-center text-sm text-ink-muted">{children}</div>;
}

export async function apiFetch<T = unknown>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: { "Content-Type": "application/json", ...(init?.headers ?? {}) },
  });
  const text = await res.text();
  const json = text ? JSON.parse(text) : {};
  if (!res.ok) {
    const msg = typeof json.error === "string" ? json.error : `Request failed (${res.status})`;
    throw new Error(msg);
  }
  return json as T;
}

export function timeAgo(iso: string | null | undefined): string {
  if (!iso) return "never";
  const then = new Date(iso).getTime();
  const s = Math.round((Date.now() - then) / 1000);
  if (s < 0) return `in ${fmt(-s)}`;
  return `${fmt(s)} ago`;
}
function fmt(s: number): string {
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.round(s / 60)}m`;
  if (s < 86400) return `${Math.round(s / 3600)}h`;
  return `${Math.round(s / 86400)}d`;
}
