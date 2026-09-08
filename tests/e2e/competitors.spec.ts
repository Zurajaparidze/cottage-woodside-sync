import { expect, test } from "@playwright/test";
import { PrismaClient } from "@prisma/client";
import { E2E_EMAIL, E2E_PASSWORD } from "./global-setup";

const DB = process.env.E2E_DATABASE_URL ?? "postgresql://woodside:woodside@localhost:5432/woodside_test?schema=public";

test.beforeEach(async () => {
  const prisma = new PrismaClient({ datasourceUrl: DB });
  try {
    await prisma.competitor.deleteMany({});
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

test("Market Pulse shows the 'add comparables' prompt with no data", async ({ page }) => {
  await login(page);
  await expect(page.getByRole("heading", { name: "Market Pulse" })).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText(/Market comparison not available yet/i)).toBeVisible();
  await expect(page.getByText(/Add comparable properties/i)).toBeVisible();
});

test("Settings › Competitors: add, see the score breakdown, log an observed price that persists", async ({ page }) => {
  await login(page);
  await page.goto("/settings");
  await page.getByRole("button", { name: "Competitors", exact: true }).click();
  await expect(page.getByText("Comparable properties")).toBeVisible();

  // add
  await page.getByLabel("Competitor name").fill("Pine Ridge Chalet");
  await page.getByRole("form", { name: "Add competitor" }).getByRole("button", { name: "Add" }).click();

  const card = page.locator("div.space-y-3").filter({ hasText: "Pine Ridge Chalet" }).first();
  await expect(card).toBeVisible();

  // score breakdown
  await card.getByRole("button", { name: "Why this score" }).click();
  await expect(card.getByText("Amenity overlap")).toBeVisible();
  await expect(card.getByText("Comparability score")).toBeVisible();

  // log an observed price (comma-typed, to reuse the pricing parser)
  await card.getByRole("button", { name: "Log observed price" }).click();
  const logBox = card.locator("div.rounded-xl.border").filter({ hasText: "Save snapshot" });
  await logBox.locator('input[inputmode="decimal"]').fill("1,250");
  await logBox.locator("input.uppercase").fill("GEL");
  await logBox.locator('input[type="date"]').fill("2026-09-01");
  await card.getByRole("button", { name: "Save snapshot" }).click();

  await expect(card.getByText(/1 logged price/)).toBeVisible();

  // reload -> the snapshot is still there in the append-only history
  await page.reload();
  await page.getByRole("button", { name: "Competitors", exact: true }).click();
  const card2 = page.locator("div.space-y-3").filter({ hasText: "Pine Ridge Chalet" }).first();
  await expect(card2.getByText(/latest 1,250 GEL on 2026-09-01/)).toBeVisible();
  await card2.getByText(/Price history \(1 snapshot/).click();
  await expect(card2.getByText(/observed 2026-09-01/)).toBeVisible();
});
