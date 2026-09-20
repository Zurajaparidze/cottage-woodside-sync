import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PrismaClient } from "@prisma/client";
import { NextRequest } from "next/server";
import { hasTestDb, resetDb, seedTopology, testPrisma } from "./helpers";

vi.mock("@/lib/session", () => ({
  requireApiUser: async () => ({ userId: "admin-1" }),
  isAuthFailure: () => false,
  getSession: async () => ({ userId: "admin-1", email: "admin@woodside.test" }),
}));

const patch = (body: unknown) =>
  new NextRequest("http://localhost/api/config", {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });

describe.skipIf(!hasTestDb)("public calendar link token (/api/config, integration)", () => {
  let prisma: PrismaClient;
  beforeEach(async () => {
    prisma = testPrisma();
    await resetDb(prisma);
    await seedTopology(prisma);
  });
  afterEach(async () => {
    await prisma.$disconnect();
  });
  afterAll(async () => {
    await prisma?.$disconnect();
  });

  it("is null until generated, then a high-entropy value once rotated", async () => {
    const { GET } = await import("@/app/api/config/route");
    const before = (await (await GET()).json()).config;
    expect(before.publicCalendarToken).toBeNull();

    const { PATCH } = await import("@/app/api/config/route");
    const res = await PATCH(patch({ rotatePublicCalendarToken: true }));
    expect(res.status).toBe(200);
    const { config } = await res.json();
    expect(typeof config.publicCalendarToken).toBe("string");
    expect(config.publicCalendarToken.length).toBeGreaterThanOrEqual(32); // base64url of 32 random bytes
    // never the same shape as a listing's outboundToken namespace / iCal path
    expect(config.publicCalendarToken).not.toMatch(/^manual:/);
  });

  it("rotating again overwrites it with a different value, invalidating the old link", async () => {
    const { PATCH } = await import("@/app/api/config/route");
    const first = (await (await PATCH(patch({ rotatePublicCalendarToken: true }))).json()).config.publicCalendarToken;
    const second = (await (await PATCH(patch({ rotatePublicCalendarToken: true }))).json()).config.publicCalendarToken;
    expect(second).not.toBe(first);

    const cfg = await prisma.propertyConfig.findFirstOrThrow();
    expect(cfg.publicCalendarToken).toBe(second); // the old one is gone, not kept as a second valid token
  });

  it("omitting rotatePublicCalendarToken leaves the existing token untouched", async () => {
    const { PATCH } = await import("@/app/api/config/route");
    const token = (await (await PATCH(patch({ rotatePublicCalendarToken: true }))).json()).config.publicCalendarToken;
    const after = (await (await PATCH(patch({ name: "Cottage Woodside" }))).json()).config;
    expect(after.publicCalendarToken).toBe(token);
  });
});
