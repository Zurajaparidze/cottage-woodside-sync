"use client";

import type { ReactNode } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { apiFetch, cn } from "@/components/ui";

const NAV = [
  { href: "/", label: "Overview" },
  { href: "/calendar", label: "Calendar" },
  { href: "/inventory", label: "Inventory" },
  { href: "/conflicts", label: "Conflicts" },
  { href: "/logs", label: "Sync log" },
  { href: "/settings", label: "Settings" },
];

export function AppShell({
  email,
  openConflicts,
  unread,
  children,
}: {
  email: string;
  openConflicts: number;
  unread: number;
  children: ReactNode;
}) {
  const pathname = usePathname();
  const router = useRouter();

  async function logout() {
    await apiFetch("/api/auth/logout", { method: "POST" }).catch(() => {});
    router.replace("/login");
    router.refresh();
  }

  return (
    <div className="mx-auto flex min-h-screen w-full max-w-6xl flex-col">
      <header className="flex items-center justify-between gap-4 border-b border-line px-4 py-3 sm:px-6">
        <div className="flex items-center gap-2.5">
          <svg width="22" height="17" viewBox="0 0 26 20" fill="none" aria-hidden className="text-pine">
            <path d="M4 19 L4 8 L7 5 L10 8 L10 19 Z" stroke="currentColor" strokeWidth="1.5" />
            <path d="M11 19 L11 4 L14.5 1 L18 4 L18 19 Z" stroke="currentColor" strokeWidth="1.5" />
            <path d="M19 19 L19 9 L21.5 6.5 L24 9 L24 19 Z" stroke="currentColor" strokeWidth="1.5" />
            <line x1="1" y1="19" x2="26" y2="19" stroke="currentColor" strokeWidth="1.5" />
          </svg>
          <span className="font-display text-sm font-bold text-ink">Cottage Woodside</span>
          <span className="hidden text-xs text-ink-muted sm:inline">· Sync engine</span>
        </div>
        <div className="flex items-center gap-3 text-xs text-ink-muted">
          <span className="hidden sm:inline">{email}</span>
          <button onClick={logout} className="rounded-md border border-line px-2 py-1 hover:border-ink-muted">
            Sign out
          </button>
        </div>
      </header>

      <nav className="flex gap-1 overflow-x-auto border-b border-line px-2 sm:px-4">
        {NAV.map((n) => {
          const active = n.href === "/" ? pathname === "/" : pathname.startsWith(n.href);
          const badge = n.href === "/conflicts" ? openConflicts : n.href === "/logs" ? 0 : 0;
          return (
            <Link
              key={n.href}
              href={n.href}
              className={cn(
                "relative whitespace-nowrap px-3 py-2.5 text-sm",
                active ? "font-semibold text-pine" : "text-ink-muted hover:text-ink",
              )}
            >
              {n.label}
              {badge > 0 ? (
                <span className="ml-1.5 rounded-full bg-crit/15 px-1.5 py-0.5 font-mono text-[10px] text-crit">{badge}</span>
              ) : null}
              {active ? <span className="absolute inset-x-2 -bottom-px h-0.5 rounded-full bg-pine" /> : null}
            </Link>
          );
        })}
        {unread > 0 ? (
          <span className="ml-auto self-center pr-2 text-xs text-ink-muted">
            {unread} unread notification{unread === 1 ? "" : "s"}
          </span>
        ) : null}
      </nav>

      <main className="flex-1 px-4 py-6 sm:px-6">{children}</main>
    </div>
  );
}
