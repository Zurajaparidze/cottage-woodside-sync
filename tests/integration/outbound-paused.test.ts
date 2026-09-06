import { afterAll, beforeEach, describe, expect, it } from "vitest";
import type { PrismaClient } from "@prisma/client";
import { NextRequest } from "next/server";
import { GET as icalGET } from "@/app/ical/[platform]/[token]/route";
import { runFeedSync } from "@/domain/ingest/runFeedSync";
import { finalizeCanonical } from "@/domain/canonical/finalize";
import { parseIcal } from "@/domain/ical/parse";
import {
  boundFixtureFetch,
  hasTestDb,
  icalWith,
  okBody,
  plusDays,
  resetDb,
  seedTopology,
  testPrisma,
} from "./helpers";

/**
 * Characterization of the outbound-paused safeguard in
 * `src/app/ical/[platform]/[token]/route.ts`. While
 * `PropertyConfig.outboundSyncEnabled` is false, every valid feed URL must serve
 * a well-formed, empty (fully-available) calendar WITHOUT consulting canonical
 * state — no matter what blocks / conflicts / GeneratedFeed rows exist.
 *
 * These tests only observe current behaviour; the safeguard's logic is not
 * changed and the flag is not left enabled.
 */

const PAUSED_BODY =
  ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//woodside-sync//outbound-paused//EN", "CALSCALE:GREGORIAN", "END:VCALENDAR"].join("\r\n") + "\r\n";
const PAUSED_ETAG = '"outbound-paused"';

describe.skipIf(!hasTestDb)("outbound-paused safeguard (integration)", () => {
  let prisma: PrismaClient;
  beforeEach(async () => {
    prisma = testPrisma();
    await resetDb(prisma);
  });
  afterAll(async () => {
    await prisma?.$disconnect();
  });

  const tokenFor = async (listingId: string) =>
    (await prisma.listingMapping.findUniqueOrThrow({ where: { id: listingId }, select: { outboundToken: true } })).outboundToken;

  const call = (platform: string, token: string, headers: Record<string, string> = {}) =>
    icalGET(new NextRequest(`http://localhost/ical/${platform}/${token}.ics`, { headers }), {
      params: Promise.resolve({ platform, token: `${token}.ics` }),
    });

  async function pause() {
    await prisma.propertyConfig.updateMany({ data: { outboundSyncEnabled: false } });
  }

  it("serves the exact empty paused calendar for every listing while paused, with real canonical blocks present", async () => {
    const { listingIds } = await seedTopology(prisma);
    const s = plusDays(15);
    const e = plusDays(20);

    // Build real internal state: blocks + a stored GeneratedFeed with ranges.
    const dirty = (await runFeedSync(listingIds["bk-1"]!, null, {
      prisma,
      fetchImpl: boundFixtureFetch(okBody(icalWith({ uid: "paused-b1@b", start: s, end: e, summary: "Reserved", prodid: "-//Booking.com//EN" }))),
    })).dirtyRoomIds;
    await finalizeCanonical(prisma, dirty);
    expect(await prisma.availabilityBlock.count()).toBeGreaterThan(0);
    expect((await prisma.generatedFeed.findUniqueOrThrow({ where: { listingId: listingIds["bk-1"]! } })).ranges).toEqual([{ start: s, end: e }]);

    await pause();

    for (const [platform, key] of [
      ["booking", "bk-1"],
      ["airbnb", "abnb-1"],
      ["airbnb", "abnb-lodge"],
      ["airbnb", "abnb-suite"],
      ["booking", "bk-5"],
    ] as const) {
      const res = await call(platform, await tokenFor(listingIds[key]!));
      expect(res.status).toBe(200);
      expect(res.headers.get("content-type")).toContain("text/calendar");
      expect(res.headers.get("x-outbound-sync")).toBe("paused");
      expect(res.headers.get("etag")).toBe(PAUSED_ETAG);
      const body = await res.text();
      expect(body).toBe(PAUSED_BODY);
      expect(body).not.toMatch(/BEGIN:VEVENT/);
      expect(parseIcal(body, { timezone: "Asia/Tbilisi", platform: platform === "airbnb" ? "AIRBNB" : "BOOKING" })).toEqual([]);
    }
  });

  it("does NOT read or rebuild GeneratedFeed while paused (deleting it changes nothing)", async () => {
    const { listingIds } = await seedTopology(prisma);
    const s = plusDays(10);
    const e = plusDays(14);
    const dirty = (await runFeedSync(listingIds["bk-2"]!, null, {
      prisma,
      fetchImpl: boundFixtureFetch(okBody(icalWith({ uid: "paused-b2@b", start: s, end: e, summary: "Reserved", prodid: "-//Booking.com//EN" }))),
    })).dirtyRoomIds;
    await finalizeCanonical(prisma, dirty);

    await pause();

    // Remove the stored feed entirely. A non-paused request would rebuild it
    // from canonical state (see the route's `if (!feed)` branch); a paused one
    // must not even look.
    await prisma.generatedFeed.deleteMany({ where: { listingId: listingIds["bk-2"]! } });

    const res = await call("booking", await tokenFor(listingIds["bk-2"]!));
    expect(res.status).toBe(200);
    expect(await res.text()).toBe(PAUSED_BODY);
    // still absent — the paused path never touched GeneratedFeed
    expect(await prisma.generatedFeed.count({ where: { listingId: listingIds["bk-2"]! } })).toBe(0);
  });

  it("still 404s an unknown token / wrong platform while paused (auth check runs before the pause branch)", async () => {
    const { listingIds } = await seedTopology(prisma);
    await pause();

    const bkToken = await tokenFor(listingIds["bk-1"]!);
    expect((await call("booking", "definitely-not-a-token")).status).toBe(404);
    expect((await call("airbnb", bkToken)).status).toBe(404); // right token, wrong platform
    expect((await call("nonsense-platform", bkToken)).status).toBe(404);
    // the valid one is 200 (paused body)
    expect((await call("booking", bkToken)).status).toBe(200);
  });

  it("honours If-None-Match with the paused etag (304) and flips the etag back on resume", async () => {
    const { listingIds } = await seedTopology(prisma);
    const s = plusDays(12);
    const e = plusDays(16);
    const dirty = (await runFeedSync(listingIds["bk-3"]!, null, {
      prisma,
      fetchImpl: boundFixtureFetch(okBody(icalWith({ uid: "paused-b3@b", start: s, end: e, summary: "Reserved", prodid: "-//Booking.com//EN" }))),
    })).dirtyRoomIds;
    await finalizeCanonical(prisma, dirty);
    const token = await tokenFor(listingIds["bk-3"]!);

    const live = await call("booking", token);
    const liveEtag = live.headers.get("etag")!;
    expect(await live.text()).toMatch(/BEGIN:VEVENT/);

    await pause();
    const paused = await call("booking", token);
    expect(paused.headers.get("etag")).toBe(PAUSED_ETAG);
    expect(paused.headers.get("etag")).not.toBe(liveEtag);
    expect((await call("booking", token, { "if-none-match": PAUSED_ETAG })).status).toBe(304);

    // resume: the untouched real feed comes straight back, same bytes / etag
    await prisma.propertyConfig.updateMany({ data: { outboundSyncEnabled: true } });
    const resumed = await call("booking", token);
    expect(resumed.headers.get("etag")).toBe(liveEtag);
    expect(await resumed.text()).toMatch(/BEGIN:VEVENT/);
  });

  it("an OPEN conflict that would force-block dates is still not served while paused", async () => {
    const { listingIds, roomIds } = await seedTopology(prisma);
    const s = plusDays(20);
    const d1 = (await runFeedSync(listingIds["abnb-3"]!, null, {
      prisma,
      fetchImpl: boundFixtureFetch(okBody(icalWith({ uid: "pc-a@a", start: s, end: plusDays(25), prodid: "-//Airbnb//EN" }))),
    })).dirtyRoomIds;
    const d2 = (await runFeedSync(listingIds["bk-3"]!, null, {
      prisma,
      fetchImpl: boundFixtureFetch(okBody(icalWith({ uid: "pc-b@b", start: plusDays(22), end: plusDays(27), summary: "Reserved", prodid: "-//Booking.com//EN" }))),
    })).dirtyRoomIds;
    const fin = await finalizeCanonical(prisma, [...new Set([...d1, ...d2])]);
    expect(fin.conflictsCreated).toBe(1);
    expect(await prisma.availabilityBlock.count({ where: { roomId: roomIds["room-3"] } })).toBeGreaterThan(0);

    await pause();
    const res = await call("booking", await tokenFor(listingIds["bk-3"]!));
    expect(await res.text()).toBe(PAUSED_BODY); // nothing blocked externally, conflict fail-safe notwithstanding
  });
});
