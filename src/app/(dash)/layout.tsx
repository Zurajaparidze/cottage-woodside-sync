import type { ReactNode } from "react";
import { DateTime } from "luxon";
import { requirePageSession } from "@/lib/session";
import { prisma } from "@/lib/prisma";
import { AppShell } from "@/components/AppShell";

export const dynamic = "force-dynamic";

export default async function DashLayout({ children }: { children: ReactNode }) {
  const { email } = await requirePageSession();
  const [cfg, openConflicts, unread, feeds] = await Promise.all([
    prisma.propertyConfig.findFirst(),
    prisma.conflict.count({ where: { status: "OPEN" } }),
    prisma.notification.count({ where: { readAt: null } }),
    prisma.feedState.findMany({
      select: { consecutiveFailures: true, lastError: true, lastSuccessAt: true },
    }),
  ]);

  const tz = cfg?.timezone ?? "Asia/Tbilisi";
  const today = DateTime.now().setZone(tz).toFormat("cccc, d LLLL");

  const failing = feeds.filter((f) => f.consecutiveFailures > 0 || f.lastError).length;
  const staleCutoff = DateTime.now().minus({ hours: 6 }).toJSDate();
  const stale = feeds.filter(
    (f) => f.consecutiveFailures === 0 && !f.lastError && (!f.lastSuccessAt || f.lastSuccessAt < staleCutoff),
  ).length;
  const feedHealth =
    failing > 0
      ? { status: "error" as const, issues: failing }
      : stale > 0
        ? { status: "degraded" as const, issues: stale }
        : { status: "healthy" as const, issues: 0 };

  return (
    <AppShell
      propertyName={cfg?.name ?? "Cottage Woodside"}
      location="Mestia, Georgia"
      today={today}
      email={email}
      outboundSyncEnabled={cfg?.outboundSyncEnabled ?? false}
      openConflicts={openConflicts}
      unread={unread}
      feedHealth={feedHealth}
    >
      {children}
    </AppShell>
  );
}
