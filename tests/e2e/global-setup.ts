import { execSync } from "node:child_process";
import { PrismaClient } from "@prisma/client";
import { hash } from "@node-rs/argon2";

export const E2E_EMAIL = "e2e@example.com";
export const E2E_PASSWORD = "e2e-password-123";

const DB = process.env.E2E_DATABASE_URL ?? "postgresql://woodside:woodside@localhost:5432/woodside_test?schema=public";

export default async function globalSetup(): Promise<void> {
  execSync("npx prisma migrate deploy", { env: { ...process.env, DATABASE_URL: DB }, stdio: "ignore" });

  const prisma = new PrismaClient({ datasourceUrl: DB });
  try {
    await prisma.$executeRawUnsafe(`
      TRUNCATE TABLE
        "SyncEvent","SyncRun","SyncLock","Notification","Conflict","AvailabilityBlock",
        "FeedFingerprint","GeneratedFeed","Reservation","PooledAllocation","FeedState",
        "ListingRoom","ListingMapping","Room","PropertyConfig","AppUser"
      RESTART IDENTITY CASCADE
    `);

    await prisma.propertyConfig.create({
      // Smoke test walks the operator happy path — not the outbound-pause switch;
      // enable it so the sticky "paused" banner (with its own Settings link) is absent.
      data: { id: "singleton", name: "Cottage Woodside", timezone: "Asia/Tbilisi", outboundSyncEnabled: true },
    });
    for (let i = 1; i <= 5; i++) {
      await prisma.room.create({ data: { slug: `room-${i}`, name: `Room ${i}`, sortOrder: i } });
    }
    await prisma.appUser.create({
      data: {
        email: E2E_EMAIL,
        passwordHash: await hash(E2E_PASSWORD, { memoryCost: 19456, timeCost: 2, parallelism: 1 }),
        displayName: "E2E",
      },
    });
  } finally {
    await prisma.$disconnect();
  }
}
