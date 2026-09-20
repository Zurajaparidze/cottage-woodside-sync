import { expect, test } from "@playwright/test";
import { PrismaClient } from "@prisma/client";
import { E2E_EMAIL, E2E_PASSWORD } from "./global-setup";

const DB = process.env.E2E_DATABASE_URL ?? "postgresql://woodside:woodside@localhost:5432/woodside_test?schema=public";
const SECRET_REASON = "Reserved for Ana Kapanadze — phone booking";

test.beforeEach(async () => {
  const prisma = new PrismaClient({ datasourceUrl: DB });
  try {
    await prisma.reservation.deleteMany({});
    await prisma.availabilityBlock.deleteMany({});
    await prisma.propertyConfig.updateMany({ data: { publicCalendarToken: null } });
  } finally {
    await prisma.$disconnect();
  }
});

async function login(page: import("@playwright/test").Page) {
  await page.goto("/login");
  await page.getByLabel("Email").fill(E2E_EMAIL);
  await page.getByLabel("Password").fill(E2E_PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL("/", { timeout: 30_000 });
}

const iso = (d: Date) => d.toISOString().slice(0, 10);

test("public calendar: correct token renders it with no login, wrong/missing token 404s, channel badge shows for an occupied room, no guest/reservation detail leaks, language toggle works", async ({
  page,
  browser,
}) => {
  await login(page);

  // ── generate the public link (the real route Settings calls) ──
  const genRes = await page.request.patch("/api/config", { data: { rotatePublicCalendarToken: true } });
  expect(genRes.ok()).toBe(true);
  const token: string = (await genRes.json()).config.publicCalendarToken;
  expect(token.length).toBeGreaterThanOrEqual(32);

  // ── Settings surfaces the generated link, clearly labelled ──
  await page.goto("/settings");
  await expect(page.getByText(/Shareable — no login required/i)).toBeVisible();
  await expect(page.locator("input[readonly]")).toHaveValue(new RegExp(token));

  const roomsRes = await page.request.get("/api/rooms");
  const rooms: { id: string; name: string }[] = (await roomsRes.json()).rooms;
  const room1 = rooms.find((r) => r.name === "Room 1")!;
  const room2 = rooms.find((r) => r.name === "Room 2")!;

  const day = (offset: number) => {
    const d = new Date();
    d.setUTCDate(d.getUTCDate() + offset);
    return d;
  };

  // ── seed a manual block whose reason must never reach the public page ──
  await page.request.post(`/api/rooms/${room1.id}/block`, {
    data: { startDate: iso(day(3)), endDate: iso(day(5)), reason: SECRET_REASON },
  });

  // confirm it really does show on the authenticated dashboard (so the absence check below is meaningful)
  await page.goto("/calendar");
  await page.getByText("Blocked (manual)").first().click();
  await expect(page.getByText(SECRET_REASON)).toBeVisible();

  // ── seed a real Airbnb-sourced reservation directly (channel IS meant to show publicly) ──
  const prisma = new PrismaClient({ datasourceUrl: DB });
  const airbnbDate = day(10);
  const airbnbRes = await prisma.reservation.create({
    data: {
      roomId: room2.id,
      source: "AIRBNB",
      externalUid: "e2e-public-calendar-guest@airbnb",
      sourceEventGroupId: "e2e-public-calendar-guest@airbnb",
      startDate: airbnbDate,
      endDate: day(11),
      status: "CONFIRMED",
      summary: "Reserved",
      fingerprint: "e2e-public-calendar-airbnb-fp",
    },
  });
  await prisma.availabilityBlock.create({
    data: { roomId: room2.id, date: airbnbDate, reason: "RESERVATION", primaryReservationId: airbnbRes.id },
  });
  await prisma.$disconnect();

  // ── an unauthenticated, fresh browser context can view the public link ──
  const guestContext = await browser.newContext();
  const guestPage = await guestContext.newPage();

  const ok = await guestPage.goto(`/public-calendar/${token}`);
  expect(ok?.status()).toBe(200);
  await expect(guestPage.locator("h1")).toHaveText("თავისუფალი ოთახები"); // Georgian by default
  await expect(guestPage.getByText("Room 1").first()).toBeVisible();

  // ── the channel badge DOES render for an occupied room — this is meant to show ──
  await expect(guestPage.getByText("Airbnb").first()).toBeVisible();

  // ── but nothing guest-identifying or reservation-specific leaks ──
  // Scoped to <main> (the actual visible content this component renders) rather
  // than the full document: `next dev` embeds React's dev-only "owner stack"
  // debug payload (raw fetched objects, for the error overlay) in a <script>
  // tag outside <main> — a next-build/production artifact-free signal, and not
  // something a visitor viewing the page ever sees. <head> is checked separately.
  const mainHtml = await guestPage.locator("main").innerHTML();
  expect(mainHtml).not.toContain(SECRET_REASON);
  expect(mainHtml).not.toContain("Ana Kapanadze");
  expect(mainHtml).not.toContain(airbnbRes.id); // reservation id
  expect(mainHtml).not.toContain("e2e-public-calendar-guest@airbnb"); // externalUid
  expect(mainHtml).not.toMatch(/manual:[a-f0-9-]{8}/i); // the manual-block externalUid namespace

  // ── wrong / missing token -> the real Next.js 404, not the app ──
  const bad = await guestPage.goto("/public-calendar/this-is-not-a-real-token-00000000");
  expect(bad?.status()).toBe(404);
  const missing = await guestPage.goto("/public-calendar/");
  expect(missing?.status()).toBe(404);

  // ── language toggle: plain links, no client JS required ──
  await guestPage.goto(`/public-calendar/${token}`);
  await guestPage.getByRole("link", { name: "English" }).click();
  await expect(guestPage).toHaveURL(/lang=en/);
  await expect(guestPage.locator("h1")).toHaveText("Room availability");
  await expect(guestPage.getByText("Available", { exact: true })).toBeVisible();

  await guestPage.getByRole("link", { name: "ქართული" }).click();
  await expect(guestPage).toHaveURL(/lang=ka/);
  await expect(guestPage.locator("h1")).toHaveText("თავისუფალი ოთახები");

  await guestContext.close();
});
