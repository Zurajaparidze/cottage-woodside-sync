import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { PrismaClient } from "@prisma/client";
import { NextRequest } from "next/server";
import { hasTestDb, plusDays, resetDb, seedTopology, testPrisma } from "./helpers";

vi.mock("@/lib/session", () => ({
  requireApiUser: async () => ({ userId: "admin-1" }),
  isAuthFailure: () => false,
  getSession: async () => ({ userId: "admin-1", email: "admin@woodside.test" }),
}));

const post = (body: unknown) =>
  new NextRequest("http://localhost/api/prices", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });

type PriceRoom = {
  id: string;
  platforms: Record<"AIRBNB" | "BOOKING", { currency: string; base: { amountMinor: number } | null; overrides: { amountMinor: number; startDate: string; endDate: string }[] }>;
};

describe.skipIf(!hasTestDb)("manual per-platform price entry API (integration)", () => {
  let prisma: PrismaClient;
  let room1: string;
  beforeEach(async () => {
    prisma = testPrisma();
    await resetDb(prisma);
    const { roomIds } = await seedTopology(prisma);
    room1 = roomIds["room-1"]!;
  });
  afterAll(async () => {
    await prisma?.$disconnect();
  });

  const getRoom = async (): Promise<PriceRoom> => {
    const { GET } = await import("@/app/api/prices/route");
    const list = await (await GET()).json();
    return list.rooms.find((r: { id: string }) => r.id === room1);
  };

  it("POST creates an Airbnb base price, and a second Airbnb base POST updates rather than stacks", async () => {
    const { POST, GET } = await import("@/app/api/prices/route");

    const a = await POST(post({ roomId: room1, platform: "AIRBNB", amountMinor: 9000 }));
    expect(a.status).toBe(201);
    const b = await POST(post({ roomId: room1, platform: "AIRBNB", amountMinor: 9500 }));
    expect(b.status).toBe(200); // updated existing base

    expect(await prisma.roomPrice.count({ where: { roomId: room1, platform: "AIRBNB", startDate: null } })).toBe(1);
    const list = await (await GET()).json();
    expect(list.airbnbCurrency).toBe("USD");
    expect(list.bookingCurrency).toBe("GEL");
    const r1 = list.rooms.find((r: { id: string }) => r.id === room1);
    expect(r1.platforms.AIRBNB.base.amountMinor).toBe(9500);
    expect(r1.platforms.AIRBNB.currency).toBe("USD");
    expect(r1.platforms.BOOKING.base).toBeNull(); // untouched
  });

  it("Airbnb (USD) and Booking.com (GEL) bases are stored independently, each in its own currency", async () => {
    const { POST } = await import("@/app/api/prices/route");
    await POST(post({ roomId: room1, platform: "AIRBNB", amountMinor: 9000 }));
    await POST(post({ roomId: room1, platform: "BOOKING", amountMinor: 24000 })); // a different number, GEL

    const rows = await prisma.roomPrice.findMany({ where: { roomId: room1, startDate: null } });
    expect(rows).toHaveLength(2);
    expect(rows.find((r) => r.platform === "AIRBNB")).toMatchObject({ amountMinor: 9000, currency: "USD" });
    expect(rows.find((r) => r.platform === "BOOKING")).toMatchObject({ amountMinor: 24000, currency: "GEL" });

    const r1 = await getRoom();
    expect(r1.platforms.AIRBNB.base?.amountMinor).toBe(9000);
    expect(r1.platforms.AIRBNB.currency).toBe("USD");
    expect(r1.platforms.BOOKING.base?.amountMinor).toBe(24000);
    expect(r1.platforms.BOOKING.currency).toBe("GEL");
  });

  it("either channel can be left unset — that stays 'not set' for that channel, never shared from the other", async () => {
    const { POST } = await import("@/app/api/prices/route");
    await POST(post({ roomId: room1, platform: "BOOKING", amountMinor: 24000 }));

    const r1 = await getRoom();
    expect(r1.platforms.BOOKING.base?.amountMinor).toBe(24000);
    expect(r1.platforms.AIRBNB.base).toBeNull();
  });

  it("POST creates a per-channel dated override; GET returns it under that channel, separate from its base", async () => {
    const { POST } = await import("@/app/api/prices/route");
    await POST(post({ roomId: room1, platform: "BOOKING", amountMinor: 24000 }));
    const ov = await POST(post({ roomId: room1, platform: "BOOKING", amountMinor: 33000, startDate: plusDays(20), endDate: plusDays(24) }));
    expect(ov.status).toBe(201);

    const r1 = await getRoom();
    expect(r1.platforms.BOOKING.overrides).toHaveLength(1);
    expect(r1.platforms.BOOKING.overrides[0]).toMatchObject({ amountMinor: 33000, startDate: plusDays(20), endDate: plusDays(24) });
    expect(r1.platforms.AIRBNB.overrides).toHaveLength(0);
  });

  it("rejects a body with no platform, and an override whose end is not after its start", async () => {
    const { POST } = await import("@/app/api/prices/route");
    expect((await POST(post({ roomId: room1, amountMinor: 9000 }))).status).toBe(400);
    const res = await POST(post({ roomId: room1, platform: "AIRBNB", amountMinor: 10000, startDate: plusDays(20), endDate: plusDays(20) }));
    expect(res.status).toBe(400);
  });

  it("PATCH updates an amount; DELETE removes an override", async () => {
    const { POST } = await import("@/app/api/prices/route");
    const { PATCH, DELETE } = await import("@/app/api/prices/[id]/route");
    const created = await (
      await POST(post({ roomId: room1, platform: "AIRBNB", amountMinor: 12000, startDate: plusDays(10), endDate: plusDays(12) }))
    ).json();
    const id: string = created.price.id;

    await PATCH(
      new NextRequest(`http://localhost/api/prices/${id}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ amountMinor: 13000 }),
      }),
      { params: Promise.resolve({ id }) },
    );
    expect((await prisma.roomPrice.findUniqueOrThrow({ where: { id } })).amountMinor).toBe(13000);

    await DELETE(new NextRequest(`http://localhost/api/prices/${id}`, { method: "DELETE" }), {
      params: Promise.resolve({ id }),
    });
    expect(await prisma.roomPrice.count({ where: { id } })).toBe(0);
  });
});
