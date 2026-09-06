import { expect, test } from "@playwright/test";
import { E2E_EMAIL, E2E_PASSWORD } from "./global-setup";

test("operator smoke: login → add listing → calendar → manual sync", async ({ page }) => {
  // --- login ---
  await page.goto("/login");
  await page.getByLabel("Email").fill(E2E_EMAIL);
  await page.getByLabel("Password").fill(E2E_PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();

  // First hit compiles the dash layout + shell on the dev server — allow for it.
  await expect(page).toHaveURL("/", { timeout: 30_000 });
  await expect(page.getByRole("heading", { name: "Overview" })).toBeVisible({ timeout: 15_000 });

  // --- add a listing via Settings ---
  await page.getByRole("link", { name: "Settings" }).click();
  await expect(page.getByRole("heading", { name: "Settings" })).toBeVisible();

  await page.getByRole("button", { name: "+ Add listing" }).click();
  await page.getByLabel("Listing name").fill("E2E Smoke Listing");
  await page.getByLabel("Import iCal URL").fill("https://www.airbnb.com/calendar/ical/e2e-smoke-token.ics");
  await page.getByRole("button", { name: "Room 1", exact: true }).click();
  await page.getByRole("button", { name: "Create" }).click();

  await expect(page.getByText("E2E Smoke Listing")).toBeVisible();

  // --- calendar renders (unified all-rooms grid, with per-day available count) ---
  await page.getByRole("link", { name: "Calendar" }).click();
  await expect(page.getByText(/Booking\.com/)).toBeVisible();
  await expect(page.getByText(/avail|Sold out/).first()).toBeVisible();

  // --- manual sync from Overview ---
  await page.getByRole("link", { name: "Overview" }).click();
  await page.getByRole("button", { name: "Sync now" }).first().click();
  await expect(page.getByText(/feed\(s\)|Skipped|change\(s\)/)).toBeVisible({ timeout: 30_000 });
});
