import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PrismaClient } from "@prisma/client";
import { NextRequest } from "next/server";
import { hasTestDb, plusDays, resetDb, seedTopology, testPrisma } from "./helpers";

// The room block/unblock routes are session-guarded; mock the single admin.
vi.mock("@/lib/session", () => ({
  requireApiUser: async () => ({ userId: "admin-1" }),
  isAuthFailure: () => false,
  getSession: async () => ({ userId: "admin-1", email: "admin@woodside.test" }),
}));

const post = (url: string, body: unknown) =>
  new NextRequest(`http://localhost${url}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
const get = (url: string) => new NextRequest(`http://localhost${url}`);

describe.skipIf(!hasTestDb)("manual room block — full flow through the existing routes (integration)", () => {
  let prisma: PrismaClient;
  let room1: string;
  let listingIds: Record<string, string>;

  const FROM = plusDays(10);
  const TO = plusDays(13); // exclusive -> nights 10, 11, 12
  const win = `?from=${plusDays(0)}&to=${plusDays(30)}`;

  beforeEach(async () => {
    prisma = testPrisma();
    await resetDb(prisma);
    const seeded = await seedTopology(prisma); // outboundSyncEnabled: true
    room1 = seeded.roomIds["room-1"]!;
    listingIds = seeded.listingIds;
  });
  afterEach(async () => {
    await prisma.$disconnect();
  });
  afterAll(async () => {
    await prisma?.$disconnect();
  });

  it("block -> canonical AvailabilityBlock(reason MANUAL) -> shows in /api/calendar & /api/inventory -> outbound feed closes those nights; unblock releases everything", async () => {
    const blockRoute = await import("@/app/api/rooms/[id]/block/route");
    const unblockRoute = await import("@/app/api/rooms/[id]/unblock/route");
    const calRoute = await import("@/app/api/calendar/route");
    const invRoute = await import("@/app/api/inventory/route");

    // ── create the manual block ──
    const res = await blockRoute.POST(post(`/api/rooms/${room1}/block`, { startDate: FROM, endDate: TO, reason: "phone booking — Ana K." }), {
      params: Promise.resolve({ id: room1 }),
    });
    expect(res.status).toBe(201);
    const { reservation } = await res.json();
    expect(reservation).toMatchObject({ source: "MANUAL", status: "BLOCKED", roomId: room1 });
    expect(reservation.externalUid).toMatch(/^manual:/);

    // ── canonical projection: one AvailabilityBlock row per blocked night, reason MANUAL ──
    const blocks = await prisma.availabilityBlock.findMany({
      where: { roomId: room1, date: { gte: new Date(`${FROM}T00:00:00Z`), lt: new Date(`${TO}T00:00:00Z`) } },
      orderBy: { date: "asc" },
    });
    expect(blocks).toHaveLength(3);
    expect(blocks.every((b) => b.reason === "MANUAL")).toBe(true);
    expect(blocks.every((b) => b.primaryReservationId === reservation.id)).toBe(true);

    // ── /api/calendar surfaces it as a MANUAL event ──
    const cal = await (await calRoute.GET(get(`/api/calendar${win}`))).json();
    const ev = cal.events.find((e: { id: string }) => e.id === reservation.id);
    expect(ev).toMatchObject({ source: "MANUAL", status: "BLOCKED", roomId: room1, listingName: "Manual block" });
    expect(cal.blocks.some((b: { roomId: string; reason: string }) => b.roomId === room1 && b.reason === "MANUAL")).toBe(true);

    // ── /api/inventory marks those nights unavailable for room 1 (4 of 5 sellable) ──
    const inv = await (await invRoute.GET(get(`/api/inventory${win}`))).json();
    const blockedDay = inv.days.find((d: { date: string }) => d.date === plusDays(11));
    const room1Cell = blockedDay.rooms.find((r: { roomId: string }) => r.roomId === room1);
    expect(room1Cell.occupiedBy).toMatchObject({ category: "MANUAL_BLOCK", countsAsUnavailable: true, source: "MANUAL" });
    expect(blockedDay.availableCount).toBe(inv.totalRooms - 1);
    expect(blockedDay.soldOut).toBe(false);
    // a night outside the block range is untouched
    const freeDay = inv.days.find((d: { date: string }) => d.date === plusDays(20));
    expect(freeDay.availableCount).toBe(inv.totalRooms);

    // ── outbound feeds for listings mapping room 1 now close those nights (sync is ON) ──
    for (const key of ["abnb-1", "bk-1"]) {
      const feed = await prisma.generatedFeed.findUniqueOrThrow({ where: { listingId: listingIds[key]! } });
      expect(feed.ranges).toEqual([{ start: FROM, end: TO }]);
      expect(feed.body).toMatch(/BEGIN:VEVENT/);
      expect(feed.body).toContain("SUMMARY:Not available");
    }
    // a listing that does NOT map room 1 is unaffected
    const bk2 = await prisma.generatedFeed.findUnique({ where: { listingId: listingIds["bk-2"]! } });
    expect(bk2?.ranges ?? []).toEqual([]);

    // ── unblock releases it everywhere ──
    const un = await unblockRoute.POST(post(`/api/rooms/${room1}/unblock`, { reservationId: reservation.id }), {
      params: Promise.resolve({ id: room1 }),
    });
    expect(un.status).toBe(200);

    expect((await prisma.reservation.findUniqueOrThrow({ where: { id: reservation.id } })).status).toBe("CANCELLED");
    expect(await prisma.availabilityBlock.count({ where: { roomId: room1, reason: "MANUAL" } })).toBe(0);

    const cal2 = await (await calRoute.GET(get(`/api/calendar${win}`))).json();
    expect(cal2.events.some((e: { id: string }) => e.id === reservation.id)).toBe(false);

    const inv2 = await (await invRoute.GET(get(`/api/inventory${win}`))).json();
    expect(inv2.days.find((d: { date: string }) => d.date === plusDays(11)).availableCount).toBe(inv2.totalRooms);

    for (const key of ["abnb-1", "bk-1"]) {
      const feed = await prisma.generatedFeed.findUniqueOrThrow({ where: { listingId: listingIds[key]! } });
      expect(feed.ranges).toEqual([]);
      expect(feed.body).not.toMatch(/BEGIN:VEVENT/);
    }
  });

  it("a guest CONFIRMED reservation on the same room outranks the manual block (RESERVATION > MANUAL) and is not a conflict", async () => {
    const blockRoute = await import("@/app/api/rooms/[id]/block/route");
    await blockRoute.POST(post(`/api/rooms/${room1}/block`, { startDate: FROM, endDate: TO }), { params: Promise.resolve({ id: room1 }) });

    // a real guest booking landing on the same nights
    const { finalizeCanonical } = await import("@/domain/canonical/finalize");
    await prisma.reservation.create({
      data: {
        roomId: room1,
        source: "AIRBNB",
        sourceListingId: listingIds["abnb-1"]!,
        externalUid: "guest-1@airbnb",
        sourceEventGroupId: "guest-1@airbnb",
        startDate: new Date(`${plusDays(11)}T00:00:00Z`),
        endDate: new Date(`${plusDays(12)}T00:00:00Z`),
        status: "CONFIRMED",
        summary: "Reserved",
        fingerprint: "guest-1-fp",
        allocationStatus: "NOT_APPLICABLE",
      },
    });
    await finalizeCanonical(prisma, [room1]);

    const day11 = await prisma.availabilityBlock.findUniqueOrThrow({
      where: { roomId_date: { roomId: room1, date: new Date(`${plusDays(11)}T00:00:00Z`) } },
    });
    expect(day11.reason).toBe("RESERVATION"); // guest booking wins the night it covers
    const day10 = await prisma.availabilityBlock.findUniqueOrThrow({
      where: { roomId_date: { roomId: room1, date: new Date(`${plusDays(10)}T00:00:00Z`) } },
    });
    expect(day10.reason).toBe("MANUAL"); // still just the manual block on the other nights

    // manual block (status BLOCKED) vs a guest CONFIRMED is NOT a conflict
    expect(await prisma.conflict.count({ where: { roomId: room1 } })).toBe(0);
  });

  it("rejects an inverted / equal date range and a missing room", async () => {
    const blockRoute = await import("@/app/api/rooms/[id]/block/route");
    const bad = await blockRoute.POST(post(`/api/rooms/${room1}/block`, { startDate: TO, endDate: FROM }), {
      params: Promise.resolve({ id: room1 }),
    });
    expect(bad.status).toBe(400);
    const equal = await blockRoute.POST(post(`/api/rooms/${room1}/block`, { startDate: FROM, endDate: FROM }), {
      params: Promise.resolve({ id: room1 }),
    });
    expect(equal.status).toBe(400);
    const noRoom = await blockRoute.POST(post(`/api/rooms/nope/block`, { startDate: FROM, endDate: TO }), {
      params: Promise.resolve({ id: "nope" }),
    });
    expect(noRoom.status).toBe(404);
    expect(await prisma.reservation.count({ where: { source: "MANUAL" } })).toBe(0);
  });
});
