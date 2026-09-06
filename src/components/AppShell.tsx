"use client";

import { useState, type ReactNode } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  AlertTriangle,
  Bell,
  BedDouble,
  CalendarDays,
  LayoutGrid,
  LogOut,
  RefreshCw,
  ScrollText,
  Settings2,
  XCircle,
} from "lucide-react";
import { cn, SyncStatusIndicator } from "@/components/ds";
import { apiFetch } from "@/components/ui";

const NAV = [
  { href: "/", label: "Overview", icon: LayoutGrid, exact: true },
  { href: "/calendar", label: "Calendar", icon: CalendarDays },
  { href: "/inventory", label: "Inventory", icon: BedDouble },
  { href: "/conflicts", label: "Conflicts", icon: AlertTriangle },
  { href: "/logs", label: "Sync Log", icon: ScrollText },
  { href: "/settings", label: "Settings", icon: Settings2 },
] as const;

export interface ShellProps {
  propertyName: string;
  location: string;
  today: string;
  email: string;
  outboundSyncEnabled: boolean;
  openConflicts: number;
  unread: number;
  feedHealth: { status: "healthy" | "degraded" | "error"; issues: number };
  children: ReactNode;
}

export function AppShell({
  propertyName,
  location,
  today,
  email,
  outboundSyncEnabled,
  openConflicts,
  unread,
  feedHealth,
  children,
}: ShellProps) {
  const pathname = usePathname();
  const router = useRouter();
  const [syncing, setSyncing] = useState(false);
  const [syncMsg, setSyncMsg] = useState<string | null>(null);

  const isActive = (href: string, exact?: boolean) =>
    exact ? pathname === href : pathname === href || pathname.startsWith(href + "/");

  async function syncAll() {
    setSyncing(true);
    setSyncMsg(null);
    try {
      const r = await apiFetch<{
        ran?: boolean;
        feedsSucceeded?: number;
        feedsAttempted?: number;
        changesDetected?: number;
        skippedReason?: string;
      }>("/api/sync", { method: "POST" });
      setSyncMsg(
        r.ran === false
          ? `Skipped — ${r.skippedReason ?? "a sync is already running"}`
          : `Synced ${r.feedsSucceeded ?? 0}/${r.feedsAttempted ?? 0} feeds · ${r.changesDetected ?? 0} change(s)`,
      );
      router.refresh();
    } catch (e) {
      setSyncMsg(e instanceof Error ? e.message : "Sync failed");
    } finally {
      setSyncing(false);
    }
  }

  async function logout() {
    await apiFetch("/api/auth/logout", { method: "POST" }).catch(() => {});
    router.replace("/login");
    router.refresh();
  }

  const banners: { icon: typeof AlertTriangle; text: ReactNode; href: string; cta: string }[] = [];
  if (!outboundSyncEnabled) {
    banners.push({
      icon: AlertTriangle,
      text: (
        <>
          Outbound sync is <b>paused</b> — Airbnb and Booking.com are being served an empty calendar, whatever the
          internal availability shows.
        </>
      ),
      href: "/settings",
      cta: "Settings",
    });
  }
  if (openConflicts > 0) {
    banners.push({
      icon: XCircle,
      text: (
        <>
          <b className="tabular-nums">{openConflicts}</b> open {openConflicts === 1 ? "conflict" : "conflicts"} — a guest
          is turned away unless resolved.
        </>
      ),
      href: "/conflicts",
      cta: "Resolve",
    });
  }

  const NavLink = ({ n, variant }: { n: (typeof NAV)[number]; variant: "side" | "bottom" }) => {
    const active = isActive(n.href, "exact" in n ? n.exact : false);
    const Icon = n.icon;
    const badge = n.href === "/conflicts" && openConflicts > 0;
    if (variant === "bottom") {
      return (
        <Link
          href={n.href}
          className={cn(
            "relative flex min-h-[56px] min-w-0 flex-1 flex-col items-center justify-center gap-1 py-2 text-[10px] font-medium",
            active ? "text-cream" : "text-cream-subtle",
          )}
        >
          <Icon className="h-5 w-5" strokeWidth={2} />
          <span className="truncate">{n.label}</span>
          {badge ? <span className="absolute right-[30%] top-2 h-1.5 w-1.5 rounded-full bg-danger" /> : null}
          {active ? <span className="absolute inset-x-5 top-0 h-0.5 rounded-full bg-sage" /> : null}
        </Link>
      );
    }
    return (
      <Link
        href={n.href}
        className={cn(
          "flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm transition-colors",
          active ? "bg-pine text-cream" : "text-cream-muted hover:bg-white/[0.06] hover:text-cream",
        )}
      >
        <Icon className="h-4 w-4 shrink-0" strokeWidth={2} />
        <span className="flex-1">{n.label}</span>
        {badge ? (
          <span className="rounded-full bg-danger px-1.5 py-0.5 text-[10px] font-semibold leading-none text-cream tabular-nums">
            {openConflicts}
          </span>
        ) : null}
      </Link>
    );
  };

  return (
    <div className="min-h-screen bg-linen lg:pl-[248px]">
      {/* ── Sidebar (desktop) ── */}
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-[248px] flex-col bg-charcoal text-cream lg:flex">
        <Link href="/" className="flex items-center gap-2.5 px-5 py-5">
          <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-linen p-1.5">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/logo-mark.png" alt="" width={24} height={24} className="h-full w-full object-contain" />
          </span>
          <div className="leading-tight">
            <div className="font-display text-[15px] font-medium">{propertyName}</div>
            <div className="text-[11px] text-cream-subtle">{location}</div>
          </div>
        </Link>
        <nav className="mt-1 flex-1 space-y-1 px-3">
          {NAV.map((n) => (
            <NavLink key={n.href} n={n} variant="side" />
          ))}
        </nav>
        <div className="border-t border-white/10 px-4 py-4">
          <div className="truncate text-[11px] text-cream-subtle">{email}</div>
          <button
            onClick={logout}
            className="mt-1.5 inline-flex items-center gap-1.5 text-xs text-cream-muted transition-colors hover:text-cream"
          >
            <LogOut className="h-3.5 w-3.5" strokeWidth={2} /> Sign out
          </button>
        </div>
      </aside>

      {/* ── Sticky header ── */}
      <header className="sticky top-0 z-20 flex items-center justify-between gap-3 border-b border-border bg-linen/90 px-4 py-2.5 backdrop-blur-sm sm:px-6">
        <div className="flex items-center gap-3">
          <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg border border-border bg-card p-1 lg:hidden">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/logo-mark.png" alt="" width={22} height={22} className="h-full w-full object-contain" />
          </span>
          <div className="leading-tight">
            <div className="text-[11px] text-ink-subtle">
              {propertyName} · {location}
            </div>
            <div className="font-display text-[15px] font-medium text-ink tabular-nums">{today}</div>
          </div>
          <span className="mx-1 hidden h-4 w-px bg-border sm:block" />
          <SyncStatusIndicator
            status={feedHealth.status}
            issues={feedHealth.issues}
            className="hidden text-ink-muted sm:inline-flex"
          />
          <SyncStatusIndicator status={feedHealth.status} issues={feedHealth.issues} compact className="ml-1 sm:hidden" />
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={syncAll}
            disabled={syncing}
            className={cn(
              "inline-flex items-center gap-1.5 rounded-xl bg-pine px-3 py-2 text-xs font-semibold text-cream transition-colors hover:bg-pine-hover",
              syncing && "opacity-60",
            )}
          >
            <RefreshCw className={cn("h-3.5 w-3.5", syncing && "animate-spin")} strokeWidth={2.5} />
            <span className="hidden sm:inline">Sync all</span>
          </button>
          <Link
            href="/logs"
            aria-label={`Notifications${unread > 0 ? ` (${unread} unread)` : ""}`}
            className="relative grid h-9 w-9 place-items-center rounded-xl border border-border text-ink-muted transition-colors hover:text-ink"
          >
            <Bell className="h-4 w-4" strokeWidth={2} />
            {unread > 0 ? <span className="absolute right-1.5 top-1.5 h-2 w-2 rounded-full bg-terracotta" /> : null}
          </Link>
        </div>
      </header>

      {/* ── Transient sync result + alert banner — normal flow, scroll away with the page ── */}
      {syncMsg ? (
        <div className="border-b border-border bg-card px-4 py-2 text-xs text-ink-muted sm:px-6">{syncMsg}</div>
      ) : null}

      {banners.length ? (
        <div className="divide-y divide-terracotta/20 border-b border-terracotta/30 bg-terracotta/10">
          {banners.map((b, i) => {
            const Icon = b.icon;
            return (
              <div
                key={i}
                className="flex items-center gap-2.5 px-4 py-2 text-xs text-terracotta sm:px-6 sm:text-[13px]"
              >
                <Icon className="h-4 w-4 shrink-0" strokeWidth={2.25} />
                <span className="flex-1">{b.text}</span>
                <Link
                  href={b.href}
                  className="shrink-0 rounded-lg border border-terracotta/40 px-2 py-1 text-[11px] font-semibold transition-colors hover:bg-terracotta/10"
                >
                  {b.cta}
                </Link>
              </div>
            );
          })}
        </div>
      ) : null}

      <main className="mx-auto max-w-6xl px-4 pb-28 pt-6 sm:px-6 lg:pb-12">{children}</main>

      {/* ── Bottom nav (mobile) ── */}
      <nav className="fixed inset-x-0 bottom-0 z-30 flex items-stretch justify-around border-t border-white/10 bg-charcoal pb-[env(safe-area-inset-bottom)] lg:hidden">
        {NAV.map((n) => (
          <NavLink key={n.href} n={n} variant="bottom" />
        ))}
      </nav>
    </div>
  );
}
