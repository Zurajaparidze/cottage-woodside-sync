import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PrismaClient } from "@prisma/client";
import { runFeedSync } from "@/domain/ingest/runFeedSync";
import { finalizeCanonical } from "@/domain/canonical/finalize";
import { captureSnapshot } from "@/domain/analytics/snapshot";
import { computeDataQuality } from "@/domain/analytics/quality";
import { buildAnalyticsOverview } from "@/domain/analytics";
import { SNAPSHOT_STALE_HOURS } from "@/domain/analytics/config";
import {
  boundFixtureFetch,
  hasTestDb,
  okBody,
  plusDays,
  resetDb,
  seedTopology,
  testPrisma,
} from "./helpers";

const cal = (...ve: string[]) => ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//x//EN", ...ve, "END:VCALENDAR"].join("\n");
const compact = (iso: string) => iso.replace(/-/g, "");
const ve = (uid: string, s: string, e: string) =>
  ["BEGIN:VEVENT", `UID:${uid}`, `DTSTART;VALUE=DATE:${compact(s)}`, `DTEND;VALUE=DATE:${compact(e)}`, "SUMMARY:Reserved", "END:VEVENT"].join("\n");

describe.skipIf(!hasTestDb)("analytics data-quality + combined overview (integration)", () => {
  let prisma: PrismaClient;
  beforeEach(async () => {
    prisma = testPrisma();
    await resetDb(prisma);
  });
  afterEach(() => vi.restoreAllMocks());
  afterAll(async () => {
    await prisma?.$disconnect();
  });

  it("reports 'no snapshot yet' before the first capture", async () => {
    await seedTopology(prisma);
    const q = await computeDataQuality(prisma);
    expect(q).toMatchObject({ ok: false, hasAnySnapshot: false, historyDays: 0, stale: true });
    expect(q.lastCaptureDate).toBeNull();
    expect(q.recentRuns).toEqual([]);
  });

  it("after a successful capture: fresh, coverage recorded, run in recentRuns", async () => {
    const { listingIds } = await seedTopology(prisma);
    await runFeedSync(listingIds["abnb-1"]!, null, {
      prisma,
      fetchImpl: boundFixtureFetch(okBody(cal(ve("q@a", plusDays(4), plusDays(7))))),
    });
    const captureDate = plusDays(0);
    await captureSnapshot(prisma, { trigger: "MANUAL", captureDate, now: new Date(`${captureDate}T02:00:00Z`) });

    const q = await computeDataQuality(prisma, { now: new Date(`${captureDate}T05:00:00Z`) });
    expect(q.ok).toBe(true);
    expect(q.hasAnySnapshot).toBe(true);
    expect(q.stale).toBe(false);
    expect(q.historyDays).toBe(1);
    expect(q.lastCaptureDate).toBe(captureDate);
    expect(q.coverage).toEqual({ airbnb: true, booking: false });
    expect(q.recentRuns).toHaveLength(1);
    expect(q.recentRuns[0]).toMatchObject({ captureDate, status: "SUCCESS" });
  });

  it("flags stale when the newest capture is older than SNAPSHOT_STALE_HOURS", async () => {
    await seedTopology(prisma);
    const captureDate = plusDays(0);
    await captureSnapshot(prisma, { trigger: "MANUAL", captureDate, now: new Date(`${captureDate}T02:00:00Z`) });

    // the run's finishedAt is real "now"; look at it from well past the stale cutoff
    const wayLater = new Date(Date.now() + (SNAPSHOT_STALE_HOURS + 3) * 3_600_000);
    const q = await computeDataQuality(prisma, { now: wayLater });
    expect(q.stale).toBe(true);
    expect(q.ok).toBe(false); // status is SUCCESS but the data is stale
  });

  it("a failed capture is recorded as FAILED with a URL-redacted error and leaves prior rows intact", async () => {
    const { listingIds } = await seedTopology(prisma);
    // a good capture first
    const good = plusDays(-1);
    await captureSnapshot(prisma, { trigger: "BACKFILL", captureDate: good, now: new Date(`${good}T02:00:00Z`) });
    const rowsBefore = await prisma.availabilitySnapshot.count();
    expect(rowsBefore).toBeGreaterThan(0);

    // force the write transaction to blow up on the next capture
    vi.spyOn(prisma, "$transaction").mockRejectedValueOnce(
      new Error("connection lost to https://db.internal/secret-token"),
    );
    const bad = plusDays(0);
    const res = await captureSnapshot(prisma, { trigger: "CRON", captureDate: bad, now: new Date(`${bad}T02:00:00Z`) });

    expect(res.ok).toBe(false);
    expect(res.error).toBeTruthy();
    expect(res.error).not.toMatch(/https?:\/\//);
    expect(res.error).toContain("[redacted-url]");

    const badRun = await prisma.snapshotRun.findUniqueOrThrow({ where: { captureDate: new Date(`${bad}T00:00:00Z`) } });
    expect(badRun.status).toBe("FAILED");
    expect(badRun.error).not.toMatch(/secret-token/);
    // the earlier good day's rows are untouched
    expect(await prisma.availabilitySnapshot.count({ where: { captureDate: new Date(`${good}T00:00:00Z`) } })).toBe(rowsBefore);
  });

  it("buildAnalyticsOverview returns all four sections in one pass", async () => {
    const { listingIds } = await seedTopology(prisma);
    const d = await runFeedSync(listingIds["bk-2"]!, null, {
      prisma,
      fetchImpl: boundFixtureFetch(okBody(cal(ve("ov@b", plusDays(3), plusDays(8))))),
    });
    await finalizeCanonical(prisma, d.dirtyRoomIds);
    const captureDate = plusDays(0);
    await captureSnapshot(prisma, { trigger: "MANUAL", captureDate, now: new Date(`${captureDate}T02:00:00Z`) });

    const a = await buildAnalyticsOverview(prisma, { now: new Date(`${captureDate}T05:00:00Z`) });
    expect(a.occupancy.source).toBe("snapshot");
    expect(a.occupancy.windows).toHaveLength(3);
    expect(a.pace.insufficientHistory).toBe(true); // only 1 snapshot
    expect(a.leadTime.available).toBe(false); // Booking feed carries no CREATED
    expect(a.quality.hasAnySnapshot).toBe(true);
  });
});
