import { afterAll, beforeEach, describe, expect, it } from "vitest";
import type { PrismaClient } from "@prisma/client";
import { createHash } from "node:crypto";
import { runFeedSync } from "@/domain/ingest/runFeedSync";
import { finalizeCanonical } from "@/domain/canonical/finalize";
import { parseIcal } from "@/domain/ical/parse";
import { GET as icalGET } from "@/app/ical/[platform]/[token]/route";
import { NextRequest } from "next/server";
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

const fp = (roomId: string, start: string, end: string): string =>
  createHash("sha256").update(`${roomId} ${start} ${end}`).digest("hex");

describe.skipIf(!hasTestDb)("outbound feeds (integration)", () => {
  let prisma: PrismaClient;
  beforeEach(async () => {
    prisma = testPrisma();
    await resetDb(prisma);
  });
  afterAll(async () => {
    await prisma?.$disconnect();
  });

  async function ingest(listingId: string, ics: string): Promise<string[]> {
    return (await runFeedSync(listingId, null, { prisma, fetchImpl: boundFixtureFetch(okBody(ics)) })).dirtyRoomIds;
  }

  it("generates a valid, generic, deterministic feed and keeps a stable etag", async () => {
    const { listingIds } = await seedTopology(prisma);
    const start = plusDays(20);
    const end = plusDays(23);
    const dirty = await ingest(
      listingIds["bk-1"]!,
      icalWith({ uid: "b1@booking.com", start, end, summary: "Reserved", prodid: "-//Booking.com//EN" }),
    );
    await finalizeCanonical(prisma, dirty);

    const feed = await prisma.generatedFeed.findUniqueOrThrow({ where: { listingId: listingIds["bk-1"]! } });
    expect(feed.ranges).toEqual([{ start, end }]);
    // no listing / room / platform / reservation identifiers leak into the feed
    expect(feed.body).not.toMatch(/Upper Chalet|Woodside #\d|Room [1-9]|Reserved|booking\.com|airbnb\.com/i);
    expect(feed.body).toContain("SUMMARY:Not available");

    // round-trips through our own parser
    const events = parseIcal(feed.body, { timezone: "Asia/Tbilisi", platform: "AIRBNB" });
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ startDate: start, endDate: end, status: "BLOCKED" });

    // deterministic: regenerating unchanged canonical yields the same bytes
    const before = feed.etag;
    await finalizeCanonical(prisma, dirty);
    const after = await prisma.generatedFeed.findUniqueOrThrow({ where: { listingId: listingIds["bk-1"]! } });
    expect(after.etag).toBe(before);
  });

  it("records emittedToListingIds for every listing covering the room", async () => {
    const { listingIds, roomIds } = await seedTopology(prisma);
    const start = plusDays(25);
    const end = plusDays(28);
    const dirty = await ingest(
      listingIds["bk-1"]!,
      icalWith({ uid: "b2@booking.com", start, end, summary: "Reserved", prodid: "-//Booking.com//EN" }),
    );
    await finalizeCanonical(prisma, dirty);

    const ledger = await prisma.feedFingerprint.findUniqueOrThrow({
      where: { fingerprint: fp(roomIds["room-1"]!, start, end) },
    });
    // every FIXED listing covering room 1; the POOL Suite floats its rooms and is
    // handled by event-level range matching instead, so it is not listed here.
    expect(new Set(ledger.emittedToListingIds)).toEqual(
      new Set([listingIds["bk-1"]!, listingIds["abnb-1"]!, listingIds["abnb-lodge"]!]),
    );
  });

  it("an Entire Lodge booking shows up in every covering listing's feed", async () => {
    const { listingIds } = await seedTopology(prisma);
    const start = plusDays(40);
    const end = plusDays(44);
    const dirty = await ingest(
      listingIds["abnb-lodge"]!,
      icalWith({ uid: "lodge2@airbnb.com", start, end, prodid: "-//Airbnb//EN" }),
    );
    await finalizeCanonical(prisma, dirty);

    for (const key of ["abnb-lodge", "abnb-1", "abnb-5", "bk-3"]) {
      const feed = await prisma.generatedFeed.findUniqueOrThrow({ where: { listingId: listingIds[key]! } });
      expect(feed.ranges).toEqual([{ start, end }]);
    }
  });

  it("Entire Lodge's own feed blocks when only an individual room is booked (reverse direction)", async () => {
    const { listingIds } = await seedTopology(prisma);
    const start = plusDays(60);
    const end = plusDays(62);
    // Nobody has booked the Lodge listing itself — only Woodside #5 (room 5).
    const dirty = await ingest(
      listingIds["abnb-5"]!,
      icalWith({ uid: "ind5@airbnb.com", start, end, prodid: "-//Airbnb//EN" }),
    );
    await finalizeCanonical(prisma, dirty);

    const lodgeFeed = await prisma.generatedFeed.findUniqueOrThrow({ where: { listingId: listingIds["abnb-lodge"]! } });
    expect(lodgeFeed.ranges).toEqual([{ start, end }]);
  });

  it("2BR Suite outbound feed auto-blocks from room contention alone, with no Suite reservation", async () => {
    const { listingIds, roomIds } = await seedTopology(prisma);
    const start = plusDays(70);
    const end = plusDays(73);

    // Individually book 3 of the Suite's 4 candidate rooms (1, 2, 3). No one has
    // booked the 2BR Suite listing itself — only 1 of its 4 pool rooms is free.
    let dirty: string[] = [];
    for (const key of ["abnb-1", "abnb-2", "abnb-3"] as const) {
      dirty = dirty.concat(
        await ingest(listingIds[key]!, icalWith({ uid: `${key}@airbnb.com`, start, end, prodid: "-//Airbnb//EN" })),
      );
    }
    await finalizeCanonical(prisma, [...new Set(dirty)]);

    expect(await prisma.pooledAllocation.count()).toBe(0); // no Suite reservation exists
    const suiteFeed = await prisma.generatedFeed.findUniqueOrThrow({ where: { listingId: listingIds["abnb-suite"]! } });
    expect(suiteFeed.ranges).toEqual([{ start, end }]);

    // room 4 (the one still free) is untouched — only rooms 1-3 are individually booked.
    expect(await prisma.availabilityBlock.count({ where: { roomId: roomIds["room-4"] } })).toBe(0);
  });

  it("2BR Suite outbound feed stays available while 2+ of its 4 pool rooms are free", async () => {
    const { listingIds } = await seedTopology(prisma);
    const start = plusDays(80);
    const end = plusDays(83);

    // Only 1 of the 4 candidate rooms taken -> 3 still free, well above the 2 required.
    const dirty = await ingest(
      listingIds["abnb-1"]!,
      icalWith({ uid: "ind1-b@airbnb.com", start, end, prodid: "-//Airbnb//EN" }),
    );
    await finalizeCanonical(prisma, dirty);

    const suiteFeed = await prisma.generatedFeed.findUniqueOrThrow({ where: { listingId: listingIds["abnb-suite"]! } });
    expect(suiteFeed.ranges).toEqual([]);
  });

  it("suppresses its own feed when re-imported (no phantom reservations, idempotent)", async () => {
    const { listingIds } = await seedTopology(prisma);
    const start = plusDays(50);
    const end = plusDays(54);
    const nativeEvent = icalWith({ uid: "ab3@airbnb.com", start, end, prodid: "-//Airbnb//EN" });
    const dirty = await ingest(listingIds["abnb-3"]!, nativeEvent);
    await finalizeCanonical(prisma, dirty);
    expect(await prisma.reservation.count({ where: { sourceListingId: listingIds["abnb-3"]! } })).toBe(1);

    // Airbnb's export now = the native reservation PLUS our imported block re-exported.
    const ourBlockVevent = (await prisma.generatedFeed.findUniqueOrThrow({ where: { listingId: listingIds["abnb-3"]! } }))
      .body.match(/BEGIN:VEVENT[\s\S]*END:VEVENT/)![0];
    const fedBack = nativeEvent.replace("END:VCALENDAR", `${ourBlockVevent}\nEND:VCALENDAR`);

    await runFeedSync(listingIds["abnb-3"]!, null, { prisma, fetchImpl: boundFixtureFetch(okBody(fedBack)) });
    await runFeedSync(listingIds["abnb-3"]!, null, { prisma, fetchImpl: boundFixtureFetch(okBody(fedBack)) });

    const rows = await prisma.reservation.findMany({ where: { sourceListingId: listingIds["abnb-3"]! } });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ externalUid: "ab3@airbnb.com", status: "CONFIRMED", cancelledAt: null });
    expect(await prisma.syncEvent.count({ where: { listingId: listingIds["abnb-3"]!, type: "LOOP_SUPPRESSED" } })).toBeGreaterThan(0);
  });

  it("serves the feed over /ical with caching semantics and 404s", async () => {
    const { listingIds } = await seedTopology(prisma);
    const token = (
      await prisma.listingMapping.findUniqueOrThrow({ where: { id: listingIds["bk-1"]! }, select: { outboundToken: true } })
    ).outboundToken;

    const call = (platform: string, tok: string, headers: Record<string, string> = {}) =>
      icalGET(new NextRequest(`http://localhost/ical/${platform}/${tok}.ics`, { headers }), {
        params: Promise.resolve({ platform, token: `${tok}.ics` }),
      });

    const ok = await call("booking", token);
    expect(ok.status).toBe(200);
    expect(ok.headers.get("content-type")).toContain("text/calendar");
    const etag = ok.headers.get("etag")!;
    expect(etag).toBeTruthy();
    expect(await ok.text()).toContain("BEGIN:VCALENDAR");

    const notModified = await call("booking", token, { "if-none-match": etag });
    expect(notModified.status).toBe(304);

    expect((await call("airbnb", token)).status).toBe(404); // right token, wrong platform
    expect((await call("booking", "nope-not-a-real-token")).status).toBe(404);
  });

  it("paused outbound sync: every feed serves an empty (fully-available) calendar regardless of canonical blocks", async () => {
    const { listingIds } = await seedTopology(prisma);
    const start = plusDays(15);
    const end = plusDays(19);

    // Real canonical blocks exist for room 1 across every covering listing.
    const dirty = await ingest(
      listingIds["bk-1"]!,
      icalWith({ uid: "paused-b1@booking.com", start, end, summary: "Reserved", prodid: "-//Booking.com//EN" }),
    );
    await finalizeCanonical(prisma, dirty);
    expect(await prisma.availabilityBlock.count()).toBeGreaterThan(0);
    expect((await prisma.generatedFeed.findUniqueOrThrow({ where: { listingId: listingIds["bk-1"]! } })).ranges).toEqual([
      { start, end },
    ]);

    const tokenFor = async (key: string) =>
      (await prisma.listingMapping.findUniqueOrThrow({ where: { id: listingIds[key]! }, select: { outboundToken: true } }))
        .outboundToken;
    const call = (platform: string, tok: string, headers: Record<string, string> = {}) =>
      icalGET(new NextRequest(`http://localhost/ical/${platform}/${tok}.ics`, { headers }), {
        params: Promise.resolve({ platform, token: `${tok}.ics` }),
      });

    // Live: the real blocked range goes out.
    const bk1 = await tokenFor("bk-1");
    const live = await call("booking", bk1);
    expect(await live.text()).toMatch(/BEGIN:VEVENT/);
    const liveEtag = live.headers.get("etag")!;

    // Pause.
    await prisma.propertyConfig.updateMany({ data: { outboundSyncEnabled: false } });

    for (const [platform, key] of [
      ["booking", "bk-1"],
      ["airbnb", "abnb-1"],
      ["airbnb", "abnb-lodge"],
    ] as const) {
      const res = await call(platform, await tokenFor(key));
      expect(res.status).toBe(200);
      expect(res.headers.get("content-type")).toContain("text/calendar");
      expect(res.headers.get("x-outbound-sync")).toBe("paused");
      const body = await res.text();
      expect(body).toContain("BEGIN:VCALENDAR");
      expect(body).not.toMatch(/BEGIN:VEVENT/); // nothing blocked
      expect(parseIcal(body, { timezone: "Asia/Tbilisi", platform: platform === "airbnb" ? "AIRBNB" : "BOOKING" })).toEqual([]);
    }

    // Etag flipped, and is stable / 304-able while paused.
    const pausedRes = await call("booking", bk1);
    const pausedEtag = pausedRes.headers.get("etag")!;
    expect(pausedEtag).not.toBe(liveEtag);
    expect((await call("booking", bk1, { "if-none-match": pausedEtag })).status).toBe(304);

    // A bogus token still 404s even while paused.
    expect((await call("booking", "not-a-real-token")).status).toBe(404);

    // Un-pause: the real feed comes straight back (GeneratedFeed was never touched).
    await prisma.propertyConfig.updateMany({ data: { outboundSyncEnabled: true } });
    const resumed = await call("booking", bk1);
    expect(await resumed.text()).toMatch(/BEGIN:VEVENT/);
    expect(resumed.headers.get("etag")).toBe(liveEtag);
  });
});
