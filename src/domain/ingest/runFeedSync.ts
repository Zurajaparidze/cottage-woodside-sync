import { createHash } from "node:crypto";
import type { Prisma, PrismaClient } from "@prisma/client";
import { open as unsealUrl } from "@/lib/crypto";
import { createNotification } from "@/lib/notify";
import { redactStr } from "@/lib/log";
import { toDbDate, isoFromDb } from "@/lib/dates";
import { fetchIcal, type FetchIcalResult } from "@/lib/net/fetchIcal";
import { parseIcal } from "@/domain/ical/parse";
import type { SourceEvent } from "@/domain/ical/types";
import { reservationFingerprint, sourceEventGroupId } from "@/domain/resolve/ids";
import { allocateLeastContended } from "@/domain/resolve/pool";
import { contentionByRoom } from "@/domain/resolve/contention";
import type { FeedRange } from "@/domain/outbound/generate";
import { diffReservations, type ExistingRow, type IncomingRow } from "@/domain/reconcile/diff";

const BACKOFF_BASE_S = 60;
const BACKOFF_CAP_S = 1800;

type FetchFn = (
  url: string,
  o: { etag?: string | null; lastModified?: string | null },
) => Promise<FetchIcalResult>;

export interface FeedSyncDeps {
  prisma: PrismaClient;
  fetchImpl?: FetchFn;
  now?: () => Date;
}

export interface FeedSyncSummary {
  ok: boolean;
  listingId: string;
  changes: number;
  /** physical rooms whose reservations changed this pass — input to finalizeCanonical */
  dirtyRoomIds: string[];
  note?: string;
}

const platformToSource = (p: "AIRBNB" | "BOOKING"): "AIRBNB" | "BOOKING" => p;

interface ResolvedRow extends IncomingRow {
  groupId: string;
  looksLikeReservation: boolean;
}

interface PoolPlan {
  groupId: string;
  externalUid: string;
  startDate: string;
  endDate: string;
  requiredCount: number;
  candidateRoomIds: string[];
  allocatedRoomIds: string[];
  existingId: string | null;
  keepConfirmed: boolean;
}

/**
 * One feed: fetch -> parse -> resolve to rooms (fixed fan-out or pool allocation)
 * -> diff vs stored rows -> apply. Produces Reservation / PooledAllocation rows,
 * FeedFingerprint bookkeeping and SyncEvent log lines. Canonical availability,
 * conflict rows and outbound feeds are computed in later phases.
 */
export async function runFeedSync(
  listingId: string,
  syncRunId: string | null,
  deps: FeedSyncDeps,
): Promise<FeedSyncSummary> {
  const { prisma } = deps;
  const doFetch: FetchFn = deps.fetchImpl ?? ((url, o) => fetchIcal(url, o));
  const now = deps.now ? deps.now() : new Date();

  const events: Prisma.SyncEventCreateManyInput[] = [];
  const logEvent = (
    level: "INFO" | "WARN" | "ERROR",
    type: string,
    message: string,
  ): void => {
    events.push({ syncRunId, listingId, level, type, message });
  };
  const flush = async (): Promise<void> => {
    if (events.length) await prisma.syncEvent.createMany({ data: events });
  };

  const listing = await prisma.listingMapping.findUnique({
    where: { id: listingId },
    include: { feedState: true, listingRooms: { include: { room: true } } },
  });
  if (!listing) return { ok: false, listingId, changes: 0, dirtyRoomIds: [], note: "listing not found" };

  const cfg = await prisma.propertyConfig.findFirst();
  const timezone = cfg?.timezone ?? "Asia/Tbilisi";
  const pollSeconds = cfg?.pollIntervalSeconds ?? 180;
  const truncatedDropPct = cfg?.truncatedFeedDropPct ?? 50;

  const fs = listing.feedState;
  const okNext = new Date(now.getTime() + pollSeconds * 1000);

  const writeFeedState = (data: Prisma.FeedStateUncheckedCreateInput): Promise<unknown> =>
    prisma.feedState.upsert({
      where: { listingId },
      create: data,
      update: { ...data, listingId: undefined },
    });

  const bumpFailure = async (msg: string): Promise<void> => {
    const failures = (fs?.consecutiveFailures ?? 0) + 1;
    const delayS = Math.min(BACKOFF_CAP_S, BACKOFF_BASE_S * 2 ** (failures - 1));
    await writeFeedState({
      listingId,
      lastFetchAt: now,
      consecutiveFailures: failures,
      nextFetchAt: new Date(now.getTime() + delayS * 1000),
      lastError: redactStr(msg).slice(0, 500),
    });
  };

  // ---------------- fetch ----------------
  let url: string;
  try {
    url = unsealUrl({
      enc: listing.icalImportUrlEnc,
      iv: listing.icalImportUrlIv,
      tag: listing.icalImportUrlTag,
    });
  } catch {
    logEvent("ERROR", "FETCH_FAILED", "could not decrypt the stored feed URL");
    await bumpFailure("decrypt failed");
    await flush();
    return { ok: false, listingId, changes: 0, dirtyRoomIds: [] };
  }

  let result: FetchIcalResult;
  try {
    result = await doFetch(url, { etag: fs?.lastEtag ?? null, lastModified: fs?.lastModified ?? null });
  } catch (err) {
    result = { status: "error", error: err instanceof Error ? err.message : String(err) };
  }

  if (result.status === "error") {
    const safe = redactStr(result.error ?? "fetch failed");
    logEvent("ERROR", "FETCH_FAILED", `fetch failed: ${safe}`);
    await bumpFailure(safe);
    await createNotification(prisma, {
      kind: "SOURCE_UNREACHABLE",
      title: `${listing.listingName}: feed unreachable`,
      body: safe,
      listingId,
    }).catch(() => {});
    await flush();
    return { ok: false, listingId, changes: 0, dirtyRoomIds: [] };
  }

  if (result.status === "not-modified") {
    logEvent("INFO", "FETCH_NOT_MODIFIED", "304 Not Modified");
    await writeFeedState({
      listingId,
      lastFetchAt: now,
      lastSuccessAt: now,
      lastEtag: fs?.lastEtag ?? null,
      lastModified: fs?.lastModified ?? null,
      lastBodyHash: fs?.lastBodyHash ?? null,
      lastEventCount: fs?.lastEventCount ?? null,
      consecutiveFailures: 0,
      nextFetchAt: okNext,
      lastError: null,
    });
    await flush();
    return { ok: true, listingId, changes: 0, dirtyRoomIds: [] };
  }

  const body = result.body ?? "";
  const bodyHash = createHash("sha256").update(body).digest("hex");

  if (fs?.lastBodyHash && fs.lastBodyHash === bodyHash) {
    logEvent("INFO", "FETCH_NOT_MODIFIED", "body unchanged (hash match)");
    await writeFeedState({
      listingId,
      lastFetchAt: now,
      lastSuccessAt: now,
      lastEtag: result.etag ?? fs.lastEtag ?? null,
      lastModified: result.lastModified ?? fs.lastModified ?? null,
      lastBodyHash: bodyHash,
      lastEventCount: fs.lastEventCount ?? null,
      consecutiveFailures: 0,
      nextFetchAt: okNext,
      lastError: null,
    });
    await flush();
    return { ok: true, listingId, changes: 0, dirtyRoomIds: [] };
  }

  // ---------------- parse ----------------
  let sourceEvents: SourceEvent[];
  try {
    sourceEvents = parseIcal(body, { timezone, platform: listing.platform });
  } catch (err) {
    const safe = redactStr(err instanceof Error ? err.message : String(err));
    logEvent("ERROR", "PARSE_ERROR", `parse failed: ${safe}`);
    await bumpFailure("parse error");
    await createNotification(prisma, {
      kind: "INVALID_FEED",
      title: `${listing.listingName}: invalid feed`,
      body: safe,
      listingId,
    }).catch(() => {});
    await flush();
    return { ok: false, listingId, changes: 0, dirtyRoomIds: [] };
  }
  logEvent("INFO", "FETCH_SUCCESS", `fetched ${sourceEvents.length} event(s)`);

  // ---------------- suppress our own echo ----------------
  // An event is the other platform handing our own block back when its UID is in
  // our namespace, or it is block-shaped and its dates exactly match a range we
  // emitted into THIS listing's outbound feed. Such events are removed before
  // resolution (never become reservations / pool allocations) and their ranges +
  // UIDs are protected so their absence isn't read as a cancellation.
  const allEventCount = new Set(sourceEvents.map((e) => e.uid)).size;
  const ownFeed = await prisma.generatedFeed.findUnique({
    where: { listingId },
    select: { ranges: true },
  });
  const emittedKeys = new Set(
    ((ownFeed?.ranges as FeedRange[] | null) ?? []).map((r) => `${r.start}|${r.end}`),
  );
  const ownUidPrefix = `woodside-${listingId}-`;
  const protectUids = new Set<string>();
  const protectRanges = new Set<string>();
  {
    const kept: SourceEvent[] = [];
    let suppressed = 0;
    for (const ev of sourceEvents) {
      // A CONFIRMED event is a real booking (deriveStatus decides that, including
      // for Booking.com's opaque "CLOSED - Not available") — never one of our own
      // emitted "Not available" blocks reflected back, so a range match against
      // our own feed must not suppress it. Only its literal UID being in our
      // namespace still counts as an echo.
      const blockShape =
        ev.status !== "CONFIRMED" &&
        (ev.status === "BLOCKED" || ev.status === "UNKNOWN" || !ev.looksLikeReservation);
      const rangeKey = `${ev.startDate}|${ev.endDate}`;
      const isEcho =
        ev.status !== "CANCELLED" &&
        (ev.uid.startsWith(ownUidPrefix) || (blockShape && emittedKeys.has(rangeKey)));
      if (isEcho) {
        suppressed += 1;
        protectUids.add(ev.uid);
        protectRanges.add(rangeKey);
        continue;
      }
      kept.push(ev);
    }
    if (suppressed) {
      logEvent(
        "INFO",
        "LOOP_SUPPRESSED",
        `ignored ${suppressed} re-imported block(s) matching this listing's own emitted feed`,
      );
      sourceEvents = kept;
    }
  }

  // ---------------- resolve to rooms ----------------
  const poolRooms = [...listing.listingRooms].sort(
    (a, b) => a.room.sortOrder - b.room.sortOrder || (a.roomId < b.roomId ? -1 : 1),
  );
  const listingRoomIds = poolRooms.map((lr) => lr.roomId);
  const isPool = listing.allocationMode === "POOL";
  const requiredCount = listing.poolUnitsPerBooking ?? listingRoomIds.length;

  const resolved: ResolvedRow[] = [];
  const poolPlans: PoolPlan[] = [];

  for (const ev of sourceEvents) {
    const groupId = sourceEventGroupId(listing.id, ev.uid);
    let roomIds: string[];

    if (!isPool) {
      roomIds = listingRoomIds;
    } else {
      const existing = await prisma.pooledAllocation.findUnique({
        where: { sourceEventGroupId: groupId },
      });

      if (ev.status === "CANCELLED") {
        roomIds = existing?.allocatedRoomIds ?? [];
      } else {
        const datesSame =
          existing != null &&
          isoFromDb(existing.startDate) === ev.startDate &&
          isoFromDb(existing.endDate) === ev.endDate;
        const keepConfirmed = existing?.status === "CONFIRMED";

        if (existing && (keepConfirmed || (existing.status === "PROVISIONAL" && datesSame))) {
          roomIds = existing.allocatedRoomIds;
        } else {
          const contention = await contentionByRoom(prisma, {
            candidateRoomIds: listingRoomIds,
            startDate: ev.startDate,
            endDate: ev.endDate,
            excludeGroupId: groupId,
          });
          roomIds = allocateLeastContended({
            candidateRoomIds: listingRoomIds,
            requiredCount,
            contention,
          });
          poolPlans.push({
            groupId,
            externalUid: ev.uid,
            startDate: ev.startDate,
            endDate: ev.endDate,
            requiredCount,
            candidateRoomIds: listingRoomIds,
            allocatedRoomIds: roomIds,
            existingId: existing?.id ?? null,
            keepConfirmed: false,
          });
        }
      }
    }

    for (const roomId of roomIds) {
      resolved.push({
        uid: ev.uid,
        roomId,
        startDate: ev.startDate,
        endDate: ev.endDate,
        status: ev.status,
        summary: ev.summary,
        description: ev.description,
        icalCreatedAt: ev.icalCreatedAt,
        icalLastModifiedAt: ev.icalLastModifiedAt,
        groupId,
        looksLikeReservation: ev.looksLikeReservation,
      });
    }
  }

  // ---------------- diff ----------------
  const existingRows = await prisma.reservation.findMany({
    where: { sourceListingId: listing.id },
    select: {
      id: true,
      externalUid: true,
      roomId: true,
      startDate: true,
      endDate: true,
      status: true,
      isEchoSuppressed: true,
      sourceEventGroupId: true,
    },
  });
  const existing: ExistingRow[] = existingRows.map((r) => ({
    id: r.id,
    uid: r.externalUid,
    roomId: r.roomId,
    startDate: isoFromDb(r.startDate),
    endDate: isoFromDb(r.endDate),
    status: r.status,
    isEchoSuppressed: r.isEchoSuppressed,
  }));

  // Count the whole feed (incl. suppressed echoes) so re-importing our own feed
  // never looks like a truncation.
  const distinctIncomingEventCount = allEventCount;
  const diff = diffReservations({
    incoming: resolved,
    existing,
    previousEventCount: fs?.lastEventCount ?? null,
    distinctIncomingEventCount,
    truncatedDropPct,
    protect: { uids: protectUids, ranges: protectRanges },
  });

  if (diff.truncated) {
    logEvent(
      "WARN",
      "FEED_TRUNCATED",
      `incoming events (${distinctIncomingEventCount}) fell >${truncatedDropPct}% below last (${fs?.lastEventCount}); cancellations skipped this pass`,
    );
    await createNotification(prisma, {
      kind: "INVALID_FEED",
      title: `${listing.listingName}: possible truncated feed`,
      body: `Only ${distinctIncomingEventCount} events vs ${fs?.lastEventCount ?? "?"} last time. Adds/updates applied, cancellations held back.`,
      listingId,
    }).catch(() => {});
  }

  const groupIdByRes = new Map(existingRows.map((r) => [r.id, r.sourceEventGroupId]));

  // ---------------- apply (writes only) ----------------
  let changes = 0;

  await prisma.$transaction(async (tx) => {
    // 1. pooled allocations
    const allocIdByGroup = new Map<string, string>();
    for (const plan of poolPlans) {
      const row = plan.existingId
        ? await tx.pooledAllocation.update({
            where: { id: plan.existingId },
            data: {
              startDate: toDbDate(plan.startDate),
              endDate: toDbDate(plan.endDate),
              allocatedRoomIds: plan.allocatedRoomIds,
              candidateRoomIds: plan.candidateRoomIds,
              requiredRoomCount: plan.requiredCount,
              status: "PROVISIONAL",
              strategy: "LEAST_CONTENDED",
              allocatedAt: now,
            },
          })
        : await tx.pooledAllocation.create({
            data: {
              sourceListingId: listing.id,
              sourceEventGroupId: plan.groupId,
              externalUid: plan.externalUid,
              startDate: toDbDate(plan.startDate),
              endDate: toDbDate(plan.endDate),
              requiredRoomCount: plan.requiredCount,
              candidateRoomIds: plan.candidateRoomIds,
              allocatedRoomIds: plan.allocatedRoomIds,
              status: "PROVISIONAL",
              strategy: "LEAST_CONTENDED",
              allocatedAt: now,
            },
          });
      allocIdByGroup.set(plan.groupId, row.id);
      logEvent(
        "INFO",
        "POOL_ALLOCATED",
        `2BR Suite ${plan.externalUid} -> rooms [${plan.allocatedRoomIds.join(", ")}] (provisional)`,
      );
    }

    // cancel pooled allocations whose event carried STATUS:CANCELLED
    for (const ev of sourceEvents) {
      if (ev.status !== "CANCELLED") continue;
      await tx.pooledAllocation.updateMany({
        where: { sourceEventGroupId: sourceEventGroupId(listing.id, ev.uid) },
        data: { status: "CANCELLED" },
      });
    }

    // 2. creates
    for (const row of diff.toCreate) {
      const r = row as ResolvedRow;
      const fp = reservationFingerprint(r.roomId, r.startDate, r.endDate);
      const ledger = await tx.feedFingerprint.findUnique({ where: { fingerprint: fp } });
      // See the pre-filter above: a CONFIRMED event is a real booking, never our
      // own reflected block, so a fingerprint-ledger hit must not suppress it.
      const blockShape =
        r.status !== "CONFIRMED" &&
        (r.status === "BLOCKED" || r.status === "UNKNOWN" || !r.looksLikeReservation);
      const isEcho =
        ledger != null &&
        ledger.active &&
        ledger.emittedToListingIds.includes(listing.id) &&
        blockShape;

      const allocId = isPool ? (allocIdByGroup.get(r.groupId) ?? null) : null;

      await tx.reservation.create({
        data: {
          roomId: r.roomId,
          source: platformToSource(listing.platform),
          sourceListingId: listing.id,
          externalUid: r.uid,
          sourceEventGroupId: r.groupId,
          pooledAllocationId: allocId,
          allocationStatus: isPool ? "PROVISIONAL" : "NOT_APPLICABLE",
          startDate: toDbDate(r.startDate),
          endDate: toDbDate(r.endDate),
          status: r.status,
          summary: r.summary,
          description: r.description,
          icalCreatedAt: r.icalCreatedAt,
          icalLastModifiedAt: r.icalLastModifiedAt,
          fingerprint: fp,
          isEchoSuppressed: isEcho,
          firstSeenAt: now,
          lastSeenAt: now,
          cancelledAt: r.status === "CANCELLED" ? now : null,
        },
      });
      changes++;

      if (isEcho) {
        await tx.feedFingerprint.update({ where: { fingerprint: fp }, data: { lastSeenEchoAt: now } });
        logEvent(
          "INFO",
          "LOOP_SUPPRESSED",
          `echo of an emitted block re-imported on ${listing.listingName}, room ${r.roomId} (${r.startDate}..${r.endDate})`,
        );
      } else if (!ledger) {
        await tx.feedFingerprint.create({
          data: {
            fingerprint: fp,
            originSource: platformToSource(listing.platform),
            originListingId: listing.id,
            originExternalUid: r.uid,
            canonicalGroupId: r.groupId,
            emittedToListingIds: [],
            active: true,
          },
        });
      }
      logEvent(
        "INFO",
        "RESERVATION_NEW",
        `new ${r.status} room ${r.roomId} (${r.startDate}..${r.endDate})${isEcho ? " [echo-suppressed]" : ""}`,
      );
    }

    // 3. updates
    for (const { id, row } of diff.toUpdate) {
      const fp = reservationFingerprint(row.roomId, row.startDate, row.endDate);
      const cancelled = row.status === "CANCELLED";
      await tx.reservation.update({
        where: { id },
        data: {
          startDate: toDbDate(row.startDate),
          endDate: toDbDate(row.endDate),
          status: row.status,
          summary: row.summary,
          description: row.description,
          icalLastModifiedAt: row.icalLastModifiedAt,
          fingerprint: fp,
          lastSeenAt: now,
          cancelledAt: cancelled ? now : null,
        },
      });
      changes++;
      logEvent(
        "INFO",
        cancelled ? "RESERVATION_CANCELLED" : "RESERVATION_MODIFIED",
        `${cancelled ? "cancelled" : "modified"} room ${row.roomId} (${row.startDate}..${row.endDate})`,
      );
    }

    // 4. cancellations (disappeared from feed)
    for (const ex of diff.toCancel) {
      await tx.reservation.update({
        where: { id: ex.id },
        data: { status: "CANCELLED", cancelledAt: now, lastSeenAt: now },
      });
      changes++;
      const gid = groupIdByRes.get(ex.id);
      if (gid) {
        await tx.feedFingerprint.updateMany({
          where: { canonicalGroupId: gid, originListingId: listing.id },
          data: { active: false },
        });
      }
      logEvent(
        "INFO",
        "RESERVATION_CANCELLED",
        `disappeared from feed: room ${ex.roomId} (${ex.startDate}..${ex.endDate})`,
      );
    }

    // 5. touch unchanged
    if (diff.unchangedIds.length) {
      await tx.reservation.updateMany({
        where: { id: { in: diff.unchangedIds } },
        data: { lastSeenAt: now },
      });
    }
  });

  await writeFeedState({
    listingId,
    lastFetchAt: now,
    lastSuccessAt: now,
    lastEtag: result.etag ?? null,
    lastModified: result.lastModified ?? null,
    lastBodyHash: bodyHash,
    lastEventCount: distinctIncomingEventCount,
    consecutiveFailures: 0,
    nextFetchAt: okNext,
    lastError: null,
  });

  const dirtyRoomIds = [
    ...new Set([
      ...diff.toCreate.map((r) => r.roomId),
      ...diff.toUpdate.map((u) => u.row.roomId),
      ...diff.toCancel.map((r) => r.roomId),
      ...poolPlans.flatMap((p) => p.allocatedRoomIds),
    ]),
  ];

  logEvent("INFO", "FEED_DONE", `${changes} change(s); ${dirtyRoomIds.length} room(s) affected`);
  await flush();
  return { ok: true, listingId, changes, dirtyRoomIds };
}
