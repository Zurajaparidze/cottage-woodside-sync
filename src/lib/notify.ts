import type { NotificationKind, Prisma, PrismaClient, SyncEventLevel } from "@prisma/client";

/**
 * MVP notifier: writes a row the dashboard shows. Later, a `Notifier` interface
 * with Telegram / email implementations fans these out; this table stays the sink.
 */
export async function createNotification(
  prisma: Pick<PrismaClient, "notification">,
  n: {
    kind: NotificationKind;
    level?: SyncEventLevel;
    title: string;
    body: string;
    listingId?: string | null;
    roomId?: string | null;
    data?: Prisma.InputJsonValue;
  },
): Promise<void> {
  await prisma.notification.create({
    data: {
      kind: n.kind,
      level: n.level ?? "WARN",
      title: n.title,
      body: n.body,
      listingId: n.listingId ?? null,
      roomId: n.roomId ?? null,
      ...(n.data === undefined ? {} : { data: n.data }),
    },
  });
}
