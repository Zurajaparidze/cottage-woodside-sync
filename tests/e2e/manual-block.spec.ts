import { expect, test } from "@playwright/test";
import { PrismaClient } from "@prisma/client";
import { E2E_EMAIL, E2E_PASSWORD } from "./global-setup";

const DB = process.env.E2E_DATABASE_URL ?? "postgresql://woodside:woodside@localhost:5432/woodside_test?schema=public";

const isoPlus = (days: number) => {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};

test.beforeEach(async () => {
  const prisma = new PrismaClient({ datasourceUrl: DB });
  try {
    await prisma.reservation.deleteMany({ where: { source: "MANUAL" } });
    await prisma.availabilityBlock.deleteMany({});
  } finally {
    await prisma.$disconnect();
  }
});

test("Calendar: block a room via the new panel, see it, then remove it", async ({ page }) => {
  await page.goto("/login");
  await page.getByLabel("Email").fill(E2E_EMAIL);
  await page.getByLabel("Password").fill(E2E_PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL("/", { timeout: 30_000 });

  await page.goto("/calendar");
  await expect(page.getByRole("heading", { name: "Calendar" })).toBeVisible({ timeout: 15_000 });

  // ── open the block panel (header button) ──
  await page.getByRole("button", { name: "Block a room" }).click();
  const panel = page.locator("div.overflow-y-auto").filter({ has: page.getByRole("button", { name: "Block room" }) });
  await expect(panel).toBeVisible();
  await expect(panel.getByText(/walk-in .*phone booking/i)).toBeVisible();

  const from = isoPlus(4);
  const to = isoPlus(6);
  await panel.locator("select").selectOption({ label: "Room 1" });
  await panel.locator('input[type="date"]').nth(0).fill(from);
  await panel.locator('input[placeholder*="phone booking"]').fill("phone booking — Ana K.");

  // ── validation: an inverted range shows a role="alert", never silent ──
  await panel.locator('input[type="date"]').nth(1).fill(from);
  await panel.getByRole("button", { name: "Block room" }).click();
  await expect(panel.locator('[role="alert"]')).toContainText(/To date must be after From/i);

  // ── fix and submit for real ──
  await panel.locator('input[type="date"]').nth(1).fill(to);
  await panel.getByRole("button", { name: "Block room" }).click();

  // panel closes; the calendar refetches and the block shows with its existing label
  await expect(panel).toHaveCount(0);
  await expect(page.getByText("Blocked (manual)").first()).toBeVisible({ timeout: 10_000 });

  // ── open it and remove the block ──
  await page.getByText("Blocked (manual)").first().click();
  const sheet = page.locator("div.overflow-y-auto").filter({ has: page.getByRole("button", { name: "Remove block" }) });
  await expect(sheet.getByText(/Entered by hand/i)).toBeVisible();
  await sheet.getByRole("button", { name: "Remove block" }).click();

  await expect(page.getByText("Blocked (manual)")).toHaveCount(0, { timeout: 10_000 });
});
