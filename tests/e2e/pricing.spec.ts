import { expect, test } from "@playwright/test";
import { PrismaClient } from "@prisma/client";
import { E2E_EMAIL, E2E_PASSWORD } from "./global-setup";

const DB = process.env.E2E_DATABASE_URL ?? "postgresql://woodside:woodside@localhost:5432/woodside_test?schema=public";

// globalSetup seeds rooms/user once for the whole run; clear manual prices before
// each test so the two cases here don't see each other's rows.
test.beforeEach(async () => {
  const prisma = new PrismaClient({ datasourceUrl: DB });
  try {
    await prisma.roomPrice.deleteMany({});
  } finally {
    await prisma.$disconnect();
  }
});

/**
 * Regression: Settings › Pricing — a base price AND a dated override for the same
 * (room, channel) both persist across a full page reload. Previously an override
 * looked like it "did nothing" — a price typed with a comma failed to parse and
 * the error blamed the (valid) date range, and a blank amount silently posted a
 * $0 override.
 */
async function login(page: import("@playwright/test").Page) {
  await page.goto("/login");
  await page.getByLabel("Email").fill(E2E_EMAIL);
  await page.getByLabel("Password").fill(E2E_PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL("/", { timeout: 30_000 });
}

async function openPricing(page: import("@playwright/test").Page) {
  await page.goto("/settings");
  await page.getByRole("button", { name: "Pricing", exact: true }).click();
  await expect(page.getByText("Room prices")).toBeVisible({ timeout: 15_000 });
  const block = page.locator("div.space-y-3.rounded-xl.border").first(); // room 1, Airbnb
  await block.waitFor();
  return {
    block,
    baseInput: block.locator('input[inputmode="decimal"]').nth(0),
    ovAmount: block.locator('input[inputmode="decimal"]').nth(1),
    from: block.locator('input[type="date"]').nth(0),
    to: block.locator('input[type="date"]').nth(1),
    save: block.getByRole("button", { name: "Save" }),
    add: block.getByRole("button", { name: "Add" }),
    error: block.locator('[role="alert"]'),
    overrideRows: block.locator("ul li"),
  };
}

test("base price + dated override both persist across a reload", async ({ page }) => {
  await login(page);

  {
    const p = await openPricing(page);
    await p.baseInput.fill("120");
    await p.save.click();
    await expect(p.baseInput).toHaveValue("120");

    // typed with a comma — must parse, not error on the (valid) dates
    await p.ovAmount.fill("1,250");
    await p.from.fill("2026-10-10");
    await p.to.fill("2026-10-14");
    await p.add.click();

    await expect(p.error).toHaveCount(0);
    await expect(p.overrideRows).toHaveCount(1);
    await expect(p.overrideRows.first()).toContainText("2026-10-10");
    await expect(p.overrideRows.first()).toContainText("2026-10-14");
    await expect(p.overrideRows.first()).toContainText("1,250"); // $1,250.00
  }

  // full reload — the component remounts and refetches from the DB
  await page.reload();

  {
    const p = await openPricing(page);
    await expect(p.baseInput).toHaveValue("120"); // base still there
    await expect(p.overrideRows).toHaveCount(1); // override still there
    await expect(p.overrideRows.first()).toContainText("2026-10-10");
    await expect(p.overrideRows.first()).toContainText("1,250");
  }

  // API confirms one base + one override row for (room 1, AIRBNB)
  const state = JSON.parse(await (await page.request.get("/api/prices")).text());
  const airbnb = state.rooms[0].platforms.AIRBNB;
  expect(airbnb.base.amountMinor).toBe(12000);
  expect(airbnb.overrides).toHaveLength(1);
  expect(airbnb.overrides[0]).toMatchObject({ amountMinor: 125000, startDate: "2026-10-10", endDate: "2026-10-14" });
});

test("a blank override amount shows a visible error and does not create a $0 row", async ({ page }) => {
  await login(page);
  const p = await openPricing(page);

  const postCount = { n: 0 };
  page.on("request", (r) => {
    if (r.url().includes("/api/prices") && r.method() === "POST") postCount.n += 1;
  });

  await p.from.fill("2026-11-01");
  await p.to.fill("2026-11-05");
  await p.add.click(); // amount left blank

  await expect(p.error).toBeVisible();
  await expect(p.error).toContainText(/valid override amount/i);
  await expect(p.overrideRows).toHaveCount(0);
  expect(postCount.n).toBe(0); // never hit the server with amountMinor: 0
});
