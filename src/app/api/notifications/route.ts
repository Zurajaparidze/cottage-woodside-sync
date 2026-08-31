import { NextResponse, type NextRequest } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireApiUser, isAuthFailure } from "@/lib/session";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const auth = await requireApiUser();
  if (isAuthFailure(auth)) return auth;

  const unreadOnly = req.nextUrl.searchParams.get("unreadOnly") === "1";
  const notifications = await prisma.notification.findMany({
    where: unreadOnly ? { readAt: null } : {},
    orderBy: { createdAt: "desc" },
    take: 100,
  });
  const unread = await prisma.notification.count({ where: { readAt: null } });
  return NextResponse.json({ notifications, unread });
}

/** Mark all as read. */
export async function POST() {
  const auth = await requireApiUser();
  if (isAuthFailure(auth)) return auth;
  await prisma.notification.updateMany({ where: { readAt: null }, data: { readAt: new Date() } });
  return NextResponse.json({ ok: true });
}
