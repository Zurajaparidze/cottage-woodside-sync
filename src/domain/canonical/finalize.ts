import type { PrismaClient } from "@prisma/client";
import { isoFromDb, shiftIso, toDbDate, todayIso } from "@/lib/dates";
import { findOverlaps } from "@/domain/conflict/detect";
import { reallocateProvisionalPools } from "@/domain/resolve/reallocate";
import { regenerateListingFeed } from "@/domain/outbound/regenerate";
import { computeRoomCanonical, type CanonConfig } from "./compute";

const HORIZON_DAYS = 24 * 31; // ~24 months
const REALLOC_MAX_PASSES = 3;

interface LoadedConfig extends CanonConfig {
  timezone: string;
  windowStart: string;
  windowEnd: string;
}

async function loadConfig(prisma: PrismaClient): Promise<LoadedConfig> {
  const cfg = await prisma.propertyConfig.findFirst();
  const timezone = cfg?.timezone ?? "Asia/Tbilisi";
  const today = todayIso(timezone);
  return {
    bufferDaysBefore: cfg?.bufferDaysBefore ?? 0,
    bufferDaysAfter: cfg?.bufferDaysAfter ?? 0,
    unknownStatusBlocks: cfg?.unknownStatusBlocks ?? true,
    conflictWidensBlocks: cfg?.conflictWidensBlocks ?? true,
    timezone,
    windowStart: shiftIso(today, -1),
    windowEnd: shiftIso(today, HORIZON_DAYS),
  };
}

export interface FinalizeResult {
  roomsProcessed: number;
  conflictsCreated: number;
  canonicalRoomsChanged: number;
  poolReallocations: number;
  feedsRegenerated: number;
}

/**
 * Run after ingestion writes for a set of affected rooms: settle provisional pool
 * allocations, detect cross-source overlaps, then recompute canonical
 * availability. Safe to call standalone (e.g. after a manual block/unblock).
 */
export async function finalizeCanonical(
  prisma: PrismaClient,
  initialRoomIds: string[],
  opts: { syncRunId?: string | null } = {},
): Promise<FinalizeResult> {
  const syncRunId = opts.syncRunId ?? null;
  const cfg = await loadConfig(prisma);
  const dirty = new Set(initialRoomIds.filter(Boolean));
  if (dirty.size === 0) {
    return {
      roomsProcessed: 0,
      conflictsCreated: 0,
      canonicalRoomsChanged: 0,
      poolReallocations: 0,
      feedsRegenerated: 0,
    };
  }

  let poolReallocations = 0;
  for (let pass = 0; pass < REALLOC_MAX_PASSES; pass++) {
    const moved = await reallocateProvisionalPools(prisma, [...dirty], syncRunId);
    if (moved.length === 0) break;
    poolReallocations += 1;
    moved.forEach((r) => dirty.add(r));
  }

  const conflictsCreated = await detectConflicts(prisma, [...dirty], syncRunId);

  let canonicalRoomsChanged = 0;
  for (const roomId of dirty) {
    if (await recomputeRoom(prisma, roomId, cfg, syncRunId)) canonicalRoomsChanged += 1;
  }

  // Regenerate every outbound feed that covers a room we touched.
  const affectedListingIds = await listingsCovering(prisma, [...dirty]);
  let feedsRegenerated = 0;
  for (const listingId of affectedListingIds) {
    try {
      await regenerateListingFeed(prisma, listingId, syncRunId);
      feedsRegenerated += 1;
    } catch {
      // a single feed failing to regenerate must not abort the pass
    }
  }

  return {
    roomsProcessed: dirty.size,
    conflictsCreated,
    canonicalRoomsChanged,
    poolReallocations,
    feedsRegenerated,
  };
}

/** Every listing whose mapped rooms (FIXED) or candidate pool (POOL) include a dirty room. */
async function listingsCovering(prisma: PrismaClient, roomIds: string[]): Promise<string[]> {
  if (roomIds.length === 0) return [];
  const links = await prisma.listingRoom.findMany({
    where: { roomId: { in: roomIds } },
    select: { listingId: true },
  });
  return [...new Set(links.map((l) => l.listingId))];
}

async function detectConflicts(
  prisma: PrismaClient,
  roomIds: string[],
  syncRunId: string | null,
): Promise<number> {
  let created = 0;
  for (const roomId of roomIds) {
    // Only a guest booking against another guest booking is a double-booking.
    // Two "not available" blocks overlapping is normal cross-calendar sync.
    const rows = await prisma.reservation.findMany({
      where: {
        roomId,
        isEchoSuppressed: false,
        cancelledAt: null,
        status: "CONFIRMED",
      },
      select: { id: true, sourceEventGroupId: true, startDate: true, endDate: true },
    });

    const pairs = findOverlaps(
      rows.map((r) => ({
        id: r.id,
        sourceEventGroupId: r.sourceEventGroupId,
        startDate: isoFromDb(r.startDate),
        endDate: isoFromDb(r.endDate),
      })),
    );

    for (const p of pairs) {
      const existing = await prisma.conflict.findUnique({
        where: { reservationAId_reservationBId: { reservationAId: p.aId, reservationBId: p.bId } },
      });
      if (existing) continue;

      await prisma.$transaction([
        prisma.conflict.create({
          data: {
            roomId,
            reservationAId: p.aId,
            reservationBId: p.bId,
            overlapStart: toDbDate(p.overlapStart),
            overlapEnd: toDbDate(p.overlapEnd),
            status: "OPEN",
          },
        }),
        prisma.syncEvent.create({
          data: {
            syncRunId,
            roomId,
            level: "WARN",
            type: "CONFLICT_DETECTED",
            message: `overlap on room ${roomId}: ${p.aId} vs ${p.bId} (${p.overlapStart}..${p.overlapEnd})`,
          },
        }),
        prisma.notification.create({
          data: {
            kind: "CONFLICT_DETECTED",
            level: "ERROR",
            title: "Double-booking detected",
            body: `Two reservations overlap ${p.overlapStart} to ${p.overlapEnd}. Both were kept — resolve on the conflicts screen.`,
            roomId,
          },
        }),
      ]);
      created += 1;
    }
  }
  return created;
}

async function recomputeRoom(
  prisma: PrismaClient,
  roomId: string,
  cfg: LoadedConfig,
  syncRunId: string | null,
): Promise<boolean> {
  const [reservations, openConflicts, existing] = await Promise.all([
    prisma.reservation.findMany({
      where: {
        roomId,
        isEchoSuppressed: false,
        cancelledAt: null,
        status: { in: ["CONFIRMED", "BLOCKED", "UNKNOWN"] },
        startDate: { lt: toDbDate(cfg.windowEnd) },
        endDate: { gt: toDbDate(cfg.windowStart) },
      },
      select: { id: true, source: true, status: true, startDate: true, endDate: true },
    }),
    prisma.conflict.findMany({
      where: { roomId, status: "OPEN" },
      select: { overlapStart: true, overlapEnd: true },
    }),
    prisma.availabilityBlock.findMany({
      where: { roomId, date: { gte: toDbDate(cfg.windowStart), lt: toDbDate(cfg.windowEnd) } },
      select: { date: true, reason: true, primaryReservationId: true },
    }),
  ]);

  const days = computeRoomCanonical(
    reservations.map((r) => ({
      id: r.id,
      source: r.source as "AIRBNB" | "BOOKING" | "MANUAL",
      status: r.status as "CONFIRMED" | "BLOCKED" | "UNKNOWN",
      startDate: isoFromDb(r.startDate),
      endDate: isoFromDb(r.endDate),
    })),
    openConflicts.map((c) => ({
      startDate: isoFromDb(c.overlapStart),
      endDate: isoFromDb(c.overlapEnd),
    })),
    cfg,
    { startDate: cfg.windowStart, endDate: cfg.windowEnd },
  );

  const wanted = new Map(days.map((d) => [d.date, d]));
  const have = new Map(existing.map((b) => [isoFromDb(b.date), b]));

  const toUpsert = days.filter((d) => {
    const h = have.get(d.date);
    return !h || h.reason !== d.reason || (h.primaryReservationId ?? null) !== d.primaryReservationId;
  });
  const toDelete = [...have.keys()].filter((iso) => !wanted.has(iso));

  if (toUpsert.length === 0 && toDelete.length === 0) return false;

  await prisma.$transaction([
    ...toUpsert.map((d) =>
      prisma.availabilityBlock.upsert({
        where: { roomId_date: { roomId, date: toDbDate(d.date) } },
        create: {
          roomId,
          date: toDbDate(d.date),
          reason: d.reason,
          primaryReservationId: d.primaryReservationId,
          contributingCount: d.contributingCount,
        },
        update: {
          reason: d.reason,
          primaryReservationId: d.primaryReservationId,
          contributingCount: d.contributingCount,
          computedAt: new Date(),
        },
      }),
    ),
    ...(toDelete.length
      ? [prisma.availabilityBlock.deleteMany({ where: { roomId, date: { in: toDelete.map(toDbDate) } } })]
      : []),
    prisma.syncEvent.create({
      data: {
        syncRunId,
        roomId,
        level: "INFO",
        type: "CANONICAL_UPDATED",
        message: `room ${roomId}: +${toUpsert.length} / -${toDelete.length} blocked day(s)`,
      },
    }),
  ]);

  return true;
}
