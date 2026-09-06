import type { PrismaClient } from "@prisma/client";
import { todayIso, shiftIso, toDbDate } from "@/lib/dates";

export type Health = "ok" | "warn" | "error";

const worse = (a: Health, b: Health): Health =>
  a === "error" || b === "error" ? "error" : a === "warn" || b === "warn" ? "warn" : "ok";

export interface OverviewListing {
  id: string;
  platform: "AIRBNB" | "BOOKING";
  kind: string;
  listingName: string;
  allocationMode: "FIXED" | "POOL";
  isActive: boolean;
  urlHint: string;
  outboundToken: string;
  rooms: { id: string; name: string }[];
  feed: {
    lastFetchAt: string | null;
    lastSuccessAt: string | null;
    nextFetchAt: string | null;
    consecutiveFailures: number;
    lastError: string | null;
    lastEventCount: number | null;
  };
  outbound: { generatedAt: string | null; rangeCount: number };
  health: Health;
}

export interface Overview {
  now: string;
  timezone: string;
  pollIntervalSeconds: number;
  /** false = every /ical/* outbound feed is serving an empty (fully-available) calendar. */
  outboundSyncEnabled: boolean;
  propagation: { toAirbnb: string; toBooking: string; note: string };
  overallHealth: Health;
  openConflicts: number;
  unreadNotifications: number;
  lastSync: {
    at: string | null;
    status: string | null;
    feedsSucceeded: number;
    feedsAttempted: number;
    changesDetected: number;
    conflictsDetected: number;
    trigger: string | null;
  } | null;
  rooms: {
    id: string;
    name: string;
    slug: string;
    sortOrder: number;
    /** nights blocked by an actual CONFIRMED guest reservation (individual, Lodge, or pool Suite). */
    reservedNights30: number;
    /** nights blocked for any other reason (manual block, or an ambiguous imported/unknown status) — real, but not a guest occupying the room. */
    otherBlockedNights30: number;
    health: Health;
    listingIds: string[];
  }[];
  listings: OverviewListing[];
}

function feedHealth(
  f: { lastSuccessAt: Date | null; consecutiveFailures: number; lastError: string | null },
  isActive: boolean,
  pollSeconds: number,
  now: number,
): Health {
  if (!isActive) return "ok";
  if (f.consecutiveFailures > 0 || f.lastError) return "error";
  if (!f.lastSuccessAt) return "warn";
  if (now - f.lastSuccessAt.getTime() > pollSeconds * 1000 * 6) return "warn";
  return "ok";
}

export async function buildOverview(prisma: PrismaClient): Promise<Overview> {
  const cfg = await prisma.propertyConfig.findFirst();
  const timezone = cfg?.timezone ?? "Asia/Tbilisi";
  const pollSeconds = cfg?.pollIntervalSeconds ?? 180;
  const now = Date.now();
  const today = todayIso(timezone);
  const in30 = shiftIso(today, 30);

  const [rooms, listings, lastRun, openConflicts, unread] = await Promise.all([
    prisma.room.findMany({
      orderBy: { sortOrder: "asc" },
      include: { listingRooms: { select: { listingId: true } } },
    }),
    prisma.listingMapping.findMany({
      orderBy: [{ platform: "asc" }, { createdAt: "asc" }],
      include: {
        feedState: true,
        generatedFeed: { select: { generatedAt: true, ranges: true } },
        listingRooms: { include: { room: { select: { id: true, name: true } } } },
      },
    }),
    prisma.syncRun.findFirst({ orderBy: { startedAt: "desc" } }),
    prisma.conflict.count({ where: { status: "OPEN" } }),
    prisma.notification.count({ where: { readAt: null } }),
  ]);

  const blockedByRoom = await prisma.availabilityBlock.groupBy({
    by: ["roomId", "reason"],
    where: { date: { gte: toDbDate(today), lt: toDbDate(in30) } },
    _count: { _all: true },
  });
  const reserved30 = new Map<string, number>();
  const otherBlocked30 = new Map<string, number>();
  for (const b of blockedByRoom) {
    const target = b.reason === "RESERVATION" ? reserved30 : otherBlocked30;
    target.set(b.roomId, (target.get(b.roomId) ?? 0) + b._count._all);
  }

  const listingHealth = new Map<string, Health>();
  const outListings: OverviewListing[] = listings.map((l) => {
    const fs = l.feedState;
    const health = feedHealth(
      {
        lastSuccessAt: fs?.lastSuccessAt ?? null,
        consecutiveFailures: fs?.consecutiveFailures ?? 0,
        lastError: fs?.lastError ?? null,
      },
      l.isActive,
      pollSeconds,
      now,
    );
    listingHealth.set(l.id, health);
    const ranges = Array.isArray(l.generatedFeed?.ranges) ? l.generatedFeed.ranges.length : 0;
    return {
      id: l.id,
      platform: l.platform,
      kind: l.kind,
      listingName: l.listingName,
      allocationMode: l.allocationMode,
      isActive: l.isActive,
      urlHint: l.icalImportUrlHint,
      outboundToken: l.outboundToken,
      rooms: l.listingRooms.map((lr) => ({ id: lr.room.id, name: lr.room.name })),
      feed: {
        lastFetchAt: fs?.lastFetchAt?.toISOString() ?? null,
        lastSuccessAt: fs?.lastSuccessAt?.toISOString() ?? null,
        nextFetchAt: fs?.nextFetchAt?.toISOString() ?? null,
        consecutiveFailures: fs?.consecutiveFailures ?? 0,
        lastError: fs?.lastError ?? null,
        lastEventCount: fs?.lastEventCount ?? null,
      },
      outbound: { generatedAt: l.generatedFeed?.generatedAt?.toISOString() ?? null, rangeCount: ranges },
      health,
    };
  });

  const outRooms = rooms.map((r) => {
    const listingIds = r.listingRooms.map((lr) => lr.listingId);
    const health = listingIds.reduce<Health>((h, id) => worse(h, listingHealth.get(id) ?? "ok"), "ok");
    return {
      id: r.id,
      name: r.name,
      slug: r.slug,
      sortOrder: r.sortOrder,
      reservedNights30: reserved30.get(r.id) ?? 0,
      otherBlockedNights30: otherBlocked30.get(r.id) ?? 0,
      health,
      listingIds,
    };
  });

  const overallHealth = outListings.reduce<Health>((h, l) => worse(h, l.health), "ok");

  return {
    now: new Date().toISOString(),
    timezone,
    pollIntervalSeconds: pollSeconds,
    outboundSyncEnabled: cfg?.outboundSyncEnabled ?? false,
    propagation: {
      toAirbnb: "≈ 0–3 h",
      toBooking: "≈ 0–4 h (tail to 24 h)",
      note: "Set by each platform's own iCal import cycle — not controllable. A manual refresh in the destination extranet cuts it to minutes.",
    },
    overallHealth,
    openConflicts,
    unreadNotifications: unread,
    lastSync: lastRun
      ? {
          at: lastRun.startedAt.toISOString(),
          status: lastRun.status,
          feedsSucceeded: lastRun.feedsSucceeded,
          feedsAttempted: lastRun.feedsAttempted,
          changesDetected: lastRun.changesDetected,
          conflictsDetected: lastRun.conflictsDetected,
          trigger: lastRun.trigger,
        }
      : null,
    rooms: outRooms,
    listings: outListings,
  };
}
