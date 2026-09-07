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

describe.skipIf(!hasTestDb)("manual price entry API (integration)", () => {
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

  it("POST creates a base price, and a second base POST updates rather than stacks", async () => {
    const { POST, GET } = await import("@/app/api/prices/route");

    const a = await POST(post({ roomId: room1, amountMinor: 9000 }));
    expect(a.status).toBe(201);
    const b = await POST(post({ roomId: room1, amountMinor: 9500 }));
    expect(b.status).toBe(200); // updated existing base

    expect(await prisma.roomPrice.count({ where: { roomId: room1, startDate: null } })).toBe(1);
    const list = await (await GET()).json();
    const r1 = list.rooms.find((r: { id: string }) => r.id === room1);
    expect(r1.base.amountMinor).toBe(9500);
    expect(list.currency).toBe("USD");
  });

  it("POST creates a dated override; GET returns it separately from the base", async () => {
    const { POST, GET } = await import("@/app/api/prices/route");
    await POST(post({ roomId: room1, amountMinor: 9000 }));
    const ov = await POST(post({ roomId: room1, amountMinor: 14000, startDate: plusDays(20), endDate: plusDays(24) }));
    expect(ov.status).toBe(201);

    const r1 = (await (await GET()).json()).rooms.find((r: { id: string }) => r.id === room1);
    expect(r1.overrides).toHaveLength(1);
    expect(r1.overrides[0]).toMatchObject({ amountMinor: 14000, startDate: plusDays(20), endDate: plusDays(24) });
  });

  it("rejects an override whose end is not after its start", async () => {
    const { POST } = await import("@/app/api/prices/route");
    const res = await POST(post({ roomId: room1, amountMinor: 10000, startDate: plusDays(20), endDate: plusDays(20) }));
    expect(res.status).toBe(400);
  });

  it("PATCH updates an amount; DELETE removes an override", async () => {
    const { POST } = await import("@/app/api/prices/route");
    const { PATCH, DELETE } = await import("@/app/api/prices/[id]/route");
    const created = await (
      await POST(post({ roomId: room1, amountMinor: 12000, startDate: plusDays(10), endDate: plusDays(12) }))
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
