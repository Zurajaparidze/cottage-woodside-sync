import type { ReactNode } from "react";
import { requirePageSession } from "@/lib/session";
import { prisma } from "@/lib/prisma";
import { AppShell } from "@/components/AppShell";

export const dynamic = "force-dynamic";

export default async function DashLayout({ children }: { children: ReactNode }) {
  const { email } = await requirePageSession();
  const [openConflicts, unread] = await Promise.all([
    prisma.conflict.count({ where: { status: "OPEN" } }),
    prisma.notification.count({ where: { readAt: null } }),
  ]);

  return (
    <AppShell email={email} openConflicts={openConflicts} unread={unread}>
      {children}
    </AppShell>
  );
}
