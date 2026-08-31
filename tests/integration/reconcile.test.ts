import { afterAll, beforeEach, describe, expect, it } from "vitest";
import type { PrismaClient } from "@prisma/client";
import { runFeedSync } from "@/domain/ingest/runFeedSync";
import { finalizeCanonical } from "@/domain/canonical/finalize";
import { boundFixtureFetch, hasTestDb, icalWith, okBody, plusDays, resetDb, seedTopology, testPrisma } from "./helpers";

const cal = (...ve: string[]) => ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//x//EN", ...ve, "END:VCALENDAR"].join("\n");
const compact = (iso: string) => iso.replace(/-/g, "");
const ve = (uid: string, start: string, end: string, summary = "Reserved", status?: string) =>
  ["BEGIN:VEVENT", `UID:${uid}`, `DTSTART;VALUE=DATE:${compact(start)}`, `DTEND;VALUE=DATE:${compact(end)}`, `SUMMARY:${summary}`, ...(status ? [`STATUS:${status}`] : []), "END:VEVENT"].join("\n");

describe.skipIf(!hasTestDb)("reconciliation matrix (integration)", () => {
  let prisma: PrismaClient;
  beforeEach(async () => {
    prisma = testPrisma();
    await resetDb(prisma);
  });
  afterAll(async () => {
    await prisma?.$disconnect();
  });

  const sync = (listingId: string, body: string) =>
    runFeedSync(listingId, null, { prisma, fetchImpl: boundFixtureFetch(okBody(body)) });

  it("NEW then MODIFIED (date shift) then MODIFIED (status) then CANCELLED", async () => {
    const { listingIds, roomIds } = await seedTopology(prisma);
    const L = listingIds["bk-2"]!;
    const s = plusDays(20);

    await sync(L, cal(ve("r1@b", s, plusDays(24))));
    let rows = await prisma.reservation.findMany({ where: { sourceListingId: L } });
    expect(rows).toHaveLength(1);
    const id = rows[0]!.id;
    expect(rows[0]).toMatchObject({ status: "CONFIRMED", roomId: roomIds["room-2"] });

    // date shift on the same UID -> update in place, same row id
    await sync(L, cal(ve("r1@b", plusDays(21), plusDays(25))));
    rows = await prisma.reservation.findMany({ where: { sourceListingId: L } });
    expect(rows).toHaveLength(1);
    expect(rows[0]!.id).toBe(id);

    // STATUS:CANCELLED in the feed -> row cancelled, still same id
    await sync(L, cal(ve("r1@b", plusDays(21), plusDays(25), "Reserved", "CANCELLED")));
    rows = await prisma.reservation.findMany({ where: { sourceListingId: L } });
    expect(rows[0]).toMatchObject({ id, status: "CANCELLED" });

    // event reappears then disappears entirely -> cancelled by absence
    await sync(L, cal(ve("r1@b", plusDays(21), plusDays(25))));
    await sync(L, cal());
    rows = await prisma.reservation.findMany({ where: { sourceListingId: L } });
    expect(rows[0]).toMatchObject({ status: "CANCELLED" });
  });

  it("a summary-only change is a no-op (no MODIFIED)", async () => {
    const { listingIds } = await seedTopology(prisma);
    const L = listingIds["bk-3"]!;
    const s = plusDays(30);
    await sync(L, cal(ve("s1@b", s, plusDays(33), "Reserved")));
    const before = await prisma.reservation.findFirstOrThrow({ where: { sourceListingId: L } });

    const r = await sync(L, cal(ve("s1@b", s, plusDays(33), "Reserved — Jane D.")));
    expect(r.changes).toBe(0);
    expect(await prisma.syncEvent.count({ where: { listingId: L, type: "RESERVATION_MODIFIED" } })).toBe(0);

    const after = await prisma.reservation.findFirstOrThrow({ where: { sourceListingId: L } });
    expect(after.id).toBe(before.id);
    expect(after.status).toBe(before.status);
    expect(after.startDate.getTime()).toBe(before.startDate.getTime());
    expect(after.endDate.getTime()).toBe(before.endDate.getTime());
  });

  it("a duplicate UID within one feed collapses to a single row", async () => {
    const { listingIds } = await seedTopology(prisma);
    const L = listingIds["bk-4"]!;
    const s = plusDays(40);
    const body = cal(ve("dup@b", s, plusDays(43)), ve("dup@b", s, plusDays(43)));
    await sync(L, body);
    expect(await prisma.reservation.count({ where: { sourceListingId: L } })).toBe(1);
    // re-running is still idempotent
    const again = await sync(L, body);
    expect(again.changes).toBe(0);
  });

  it("the same stay via a combined listing AND an individual room feed is not a conflict", async () => {
    const { listingIds, roomIds } = await seedTopology(prisma);
    const s = plusDays(50);
    const e = plusDays(54);

    // Entire Lodge is booked (guest reservation) -> fans to all 5 rooms
    const dLodge = (await runFeedSync(listingIds["abnb-lodge"]!, null, {
      prisma,
      fetchImpl: boundFixtureFetch(okBody(cal(ve("lodge@a", s, e)))),
    })).dirtyRoomIds;

    // Airbnb's individual Woodside #1 feed then shows those dates as a plain block
    const d1 = (await runFeedSync(listingIds["abnb-1"]!, null, {
      prisma,
      fetchImpl: boundFixtureFetch(okBody(cal(ve("w1blk@a", s, e, "Airbnb (Not available)")))),
    })).dirtyRoomIds;

    const fin = await finalizeCanonical(prisma, [...new Set([...dLodge, ...d1])]);
    expect(fin.conflictsCreated).toBe(0);

    // room 1 is blocked once, attributed to the guest reservation (higher priority)
    const blocks = await prisma.availabilityBlock.findMany({ where: { roomId: roomIds["room-1"] } });
    expect(blocks).toHaveLength(4);
    expect(blocks.every((b) => b.reason === "RESERVATION")).toBe(true);
  });
});
