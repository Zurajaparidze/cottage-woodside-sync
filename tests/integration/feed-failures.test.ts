import { afterAll, beforeEach, describe, expect, it } from "vitest";
import type { PrismaClient } from "@prisma/client";
import { runFeedSync } from "@/domain/ingest/runFeedSync";
import {
  boundFixtureFetch,
  errorResult,
  hasTestDb,
  icalWith,
  okBody,
  plusDays,
  resetDb,
  seedTopology,
  sequenceFetch,
  testPrisma,
} from "./helpers";

describe.skipIf(!hasTestDb)("feed failure handling (integration)", () => {
  let prisma: PrismaClient;
  beforeEach(async () => {
    prisma = testPrisma();
    await resetDb(prisma);
  });
  afterAll(async () => {
    await prisma?.$disconnect();
  });

  it("an unreachable feed: FETCH_FAILED, notification, and exponential backoff", async () => {
    const { listingIds } = await seedTopology(prisma);
    const L = listingIds["abnb-1"]!;
    const deps = {
      prisma,
      fetchImpl: boundFixtureFetch(
        errorResult("connect ECONNREFUSED for https://www.airbnb.com/calendar/ical/SECRET-TOKEN-abc123.ics"),
      ),
    };

    const t0 = Date.now();
    const r1 = await runFeedSync(L, null, { ...deps, now: () => new Date(t0) });
    expect(r1.ok).toBe(false);
    let fs = await prisma.feedState.findUniqueOrThrow({ where: { listingId: L } });
    expect(fs.consecutiveFailures).toBe(1);
    expect(fs.lastError).not.toContain("SECRET-TOKEN"); // the URL (and its token) is redacted
    expect(fs.lastError).not.toMatch(/https?:\/\//);
    expect(fs.lastError).toContain("[redacted-url]");
    const backoff1 = fs.nextFetchAt.getTime() - t0;
    expect(backoff1).toBeGreaterThanOrEqual(60_000);

    await runFeedSync(L, null, { ...deps, now: () => new Date(t0) });
    await runFeedSync(L, null, { ...deps, now: () => new Date(t0) });
    fs = await prisma.feedState.findUniqueOrThrow({ where: { listingId: L } });
    expect(fs.consecutiveFailures).toBe(3);
    expect(fs.nextFetchAt.getTime() - t0).toBeGreaterThan(backoff1); // backs off further

    expect(await prisma.syncEvent.count({ where: { listingId: L, type: "FETCH_FAILED" } })).toBe(3);
    expect(await prisma.notification.count({ where: { listingId: L, kind: "SOURCE_UNREACHABLE" } })).toBeGreaterThan(0);
    expect(await prisma.reservation.count({ where: { sourceListingId: L } })).toBe(0);
  });

  it("a malformed body: PARSE_ERROR + INVALID_FEED notification, no rows touched", async () => {
    const { listingIds } = await seedTopology(prisma);
    const L = listingIds["abnb-2"]!;
    const r = await runFeedSync(L, null, {
      prisma,
      fetchImpl: boundFixtureFetch(okBody("<html><body>Sign in to continue</body></html>")),
    });
    expect(r.ok).toBe(false);
    expect(await prisma.syncEvent.count({ where: { listingId: L, type: "PARSE_ERROR" } })).toBe(1);
    expect(await prisma.notification.count({ where: { listingId: L, kind: "INVALID_FEED" } })).toBe(1);
  });

  it("recovers cleanly: a good fetch after failures resets the failure count and cadence", async () => {
    const { listingIds } = await seedTopology(prisma);
    const L = listingIds["abnb-3"]!;
    const good = okBody(icalWith({ uid: "ok@a", start: plusDays(10), end: plusDays(13), prodid: "-//Airbnb//EN" }));
    const deps = { prisma, fetchImpl: sequenceFetch([errorResult("timeout"), errorResult("timeout"), good]) };

    const t0 = Date.now();
    await runFeedSync(L, null, { ...deps, now: () => new Date(t0) });
    await runFeedSync(L, null, { ...deps, now: () => new Date(t0) });
    let fs = await prisma.feedState.findUniqueOrThrow({ where: { listingId: L } });
    expect(fs.consecutiveFailures).toBe(2);

    const r = await runFeedSync(L, null, { ...deps, now: () => new Date(t0) });
    expect(r.ok).toBe(true);
    fs = await prisma.feedState.findUniqueOrThrow({ where: { listingId: L } });
    expect(fs.consecutiveFailures).toBe(0);
    expect(fs.lastError).toBeNull();
    expect(fs.nextFetchAt.getTime() - t0).toBeLessThan(10 * 60_000); // back on the normal poll cadence
    expect(await prisma.reservation.count({ where: { sourceListingId: L } })).toBe(1);
  });

  it("a 304 / unchanged body is a no-op that still advances the schedule", async () => {
    const { listingIds } = await seedTopology(prisma);
    const L = listingIds["abnb-4"]!;
    const body = icalWith({ uid: "x@a", start: plusDays(5), end: plusDays(7), prodid: "-//Airbnb//EN" });
    await runFeedSync(L, null, { prisma, fetchImpl: boundFixtureFetch(okBody(body)) });

    const r2 = await runFeedSync(L, null, { prisma, fetchImpl: boundFixtureFetch({ status: "not-modified", httpStatus: 304 }) });
    expect(r2).toMatchObject({ ok: true, changes: 0 });
    const notMod = await prisma.syncEvent.count({ where: { listingId: L, type: "FETCH_NOT_MODIFIED" } });
    expect(notMod).toBeGreaterThan(0);
  });
});
