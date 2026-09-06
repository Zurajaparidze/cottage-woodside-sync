import type { PrismaClient } from "@prisma/client";
import { isoFromDb, shiftIso, todayIso } from "@/lib/dates";
import { buildInventory } from "./inventory";

/**
 * The Overview "command center" read-model. Everything here is real data:
 * inventory (canonical AvailabilityBlock), FeedState, Conflict, SyncRun,
 * PropertyConfig. No fabricated numbers.
 */

export type CcDayState = "free" | "reserved" | "blocked";
export type CcChannel = "AIRBNB" | "BOOKING" | "MANUAL";
type CcHealth = "healthy" | "degraded" | "error";

export interface CcConflictSide {
  channel: CcChannel;
  label: string;
  dates: string;
}
export interface CcConflict {
  id: string;
  roomName: string;
  overlapStart: string;
  overlapEnd: string;
  detectedAtIso: string;
  sideA: CcConflictSide;
  sideB: CcConflictSide;
}
export interface CcFeedIssue {
  listingId: string;
  listingName: string;
  platform: "AIRBNB" | "BOOKING";
  error: string;
  consecutiveFailures: number;
  lastSuccessAtIso: string | null;
}
export interface CcRoom {
  id: string;
  name: string;
  days: CcDayState[];
  reservedNights: number;
  channels: CcChannel[];
}
export interface CcChannelStatus {
  platform: "AIRBNB" | "BOOKING";
  label: string;
  listings: number;
  failing: number;
  lastSuccessAtIso: string | null;
  status: CcHealth;
}

export interface CommandCenter {
  todayIso: string;
  timezone: string;
  horizonDays: number;
  totalRooms: number;
  availableToday: number;
  occupiedToday: number;
  occupancyPct: number;
  occupiedRoomNights: number;
  totalRoomNights: number;
  openConflicts: number;
  outboundSyncEnabled: boolean;
  syncHealth: { status: CcHealth; okFeeds: number; totalFeeds: number };
  lastSync: {
    atIso: string;
    trigger: string;
    feedsSucceeded: number;
    feedsAttempted: number;
    changesDetected: number;
  } | null;
  conflicts: CcConflict[];
  feedIssues: CcFeedIssue[];
  rooms: CcRoom[];
  channels: CcChannelStatus[];
}

const STALE_MS = 6 * 60 * 60 * 1000;
const HORIZON = 30;

function feedFailing(fs: { consecutiveFailures: number; lastError: string | null } | null): boolean {
  return !!fs && (fs.consecutiveFailures > 0 || !!fs.lastError);
}
function feedStale(
  fs: { consecutiveFailures: number; lastError: string | null; lastSuccessAt: Date | null } | null,
  now: number,
): boolean {
  if (!fs || feedFailing(fs)) return false;
  return !fs.lastSuccessAt || now - fs.lastSuccessAt.getTime() > STALE_MS;
}

export async function buildCommandCenter(prisma: PrismaClient): Promise<CommandCenter> {
  const cfg = await prisma.propertyConfig.findFirst();
  const tz = cfg?.timezone ?? "Asia/Tbilisi";
  const from = todayIso(tz);
  const to = shiftIso(from, HORIZON);
  const now = Date.now();

  const [inv, rooms, listings, openConflicts, lastRun] = await Promise.all([
    buildInventory(prisma, { from, to }),
    prisma.room.findMany({
      orderBy: { sortOrder: "asc" },
      include: { listingRooms: { include: { listing: { select: { platform: true } } } } },
    }),
    prisma.listingMapping.findMany({
      select: {
        id: true,
        listingName: true,
        platform: true,
        feedState: {
          select: { lastSuccessAt: true, lastError: true, consecutiveFailures: true },
        },
      },
    }),
    prisma.conflict.findMany({
      where: { status: "OPEN" },
      orderBy: { detectedAt: "desc" },
      include: {
        room: { select: { name: true } },
        reservationA: {
          select: { source: true, startDate: true, endDate: true, sourceListing: { select: { listingName: true } } },
        },
        reservationB: {
          select: { source: true, startDate: true, endDate: true, sourceListing: { select: { listingName: true } } },
        },
      },
    }),
    prisma.syncRun.findFirst({ orderBy: { startedAt: "desc" } }),
  ]);

  const totalRooms = inv.totalRooms;
  const dayCount = inv.days.length || HORIZON;
  const totalRoomNights = totalRooms * dayCount;
  const occupiedRoomNights = inv.days.reduce((n, d) => n + (totalRooms - d.availableCount), 0);
  const occupancyPct = totalRoomNights > 0 ? Math.round((occupiedRoomNights / totalRoomNights) * 100) : 0;
  const availableToday = inv.days[0]?.availableCount ?? totalRooms;
  const occupiedToday = totalRooms - availableToday;

  const byDay = inv.days.map((d) => new Map(d.rooms.map((r) => [r.roomId, r.occupiedBy])));
  const ccRooms: CcRoom[] = rooms.map((room) => {
    const days: CcDayState[] = byDay.map((m) => {
      const occ = m.get(room.id);
      if (occ === undefined || occ === null) return "free";
      return occ.countsAsUnavailable ? "reserved" : "blocked";
    });
    const channels = [...new Set(room.listingRooms.map((lr) => lr.listing.platform as CcChannel))];
    return { id: room.id, name: room.name, days, reservedNights: days.filter((s) => s === "reserved").length, channels };
  });

  const channels: CcChannelStatus[] = (["AIRBNB", "BOOKING"] as const).map((platform) => {
    const rows = listings.filter((l) => l.platform === platform);
    const failing = rows.filter((l) => feedFailing(l.feedState)).length;
    const times = rows
      .map((l) => l.feedState?.lastSuccessAt?.getTime())
      .filter((t): t is number => typeof t === "number");
    const lastSuccessAtIso = times.length ? new Date(Math.max(...times)).toISOString() : null;
    const status: CcHealth = failing > 0 ? "error" : rows.some((l) => feedStale(l.feedState, now)) ? "degraded" : "healthy";
    return {
      platform,
      label: platform === "AIRBNB" ? "Airbnb" : "Booking.com",
      listings: rows.length,
      failing,
      lastSuccessAtIso,
      status,
    };
  });

  const failingAll = listings.filter((l) => feedFailing(l.feedState)).length;
  const okFeeds = listings.filter((l) => !feedFailing(l.feedState) && !!l.feedState?.lastSuccessAt).length;
  const syncStatus: CcHealth =
    failingAll > 0 ? "error" : listings.some((l) => feedStale(l.feedState, now)) ? "degraded" : "healthy";

  const feedIssues: CcFeedIssue[] = listings
    .filter((l) => feedFailing(l.feedState))
    .map((l) => ({
      listingId: l.id,
      listingName: l.listingName,
      platform: l.platform as "AIRBNB" | "BOOKING",
      error: l.feedState?.lastError ?? "sync failing",
      consecutiveFailures: l.feedState?.consecutiveFailures ?? 0,
      lastSuccessAtIso: l.feedState?.lastSuccessAt?.toISOString() ?? null,
    }));

  const toSide = (r: {
    source: string;
    startDate: Date;
    endDate: Date;
    sourceListing: { listingName: string } | null;
  }): CcConflictSide => ({
    channel: r.source as CcChannel,
    label: r.sourceListing?.listingName ?? (r.source === "MANUAL" ? "Manual block" : "Reservation"),
    dates: `${isoFromDb(r.startDate)} → ${isoFromDb(r.endDate)}`,
  });
  const conflicts: CcConflict[] = openConflicts.map((c) => ({
    id: c.id,
    roomName: c.room.name,
    overlapStart: isoFromDb(c.overlapStart),
    overlapEnd: isoFromDb(c.overlapEnd),
    detectedAtIso: c.detectedAt.toISOString(),
    sideA: toSide(c.reservationA),
    sideB: toSide(c.reservationB),
  }));

  return {
    todayIso: from,
    timezone: tz,
    horizonDays: HORIZON,
    totalRooms,
    availableToday,
    occupiedToday,
    occupancyPct,
    occupiedRoomNights,
    totalRoomNights,
    openConflicts: openConflicts.length,
    outboundSyncEnabled: cfg?.outboundSyncEnabled ?? false,
    syncHealth: { status: syncStatus, okFeeds, totalFeeds: listings.length },
    lastSync: lastRun
      ? {
          atIso: lastRun.startedAt.toISOString(),
          trigger: lastRun.trigger,
          feedsSucceeded: lastRun.feedsSucceeded,
          feedsAttempted: lastRun.feedsAttempted,
          changesDetected: lastRun.changesDetected,
        }
      : null,
    conflicts,
    feedIssues,
    rooms: ccRooms,
    channels,
  };
}
