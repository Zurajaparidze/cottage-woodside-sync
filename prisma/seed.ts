// Seeds the fixed topology for Cottage Woodside:
//   1 PropertyConfig · 5 rooms · 12 listing mappings (7 Airbnb + 5 Booking.com)
// Import URLs are placeholders — real ones are entered later via the Settings UI.
// Idempotent: safe to re-run.
import { PrismaClient, type Platform, type ListingKind, type AllocationMode } from "@prisma/client";
import { randomBytes } from "node:crypto";
import { seal, maskUrl } from "@/lib/crypto";

const prisma = new PrismaClient();

const PLACEHOLDER_URL = "https://replace-me.invalid/ical/placeholder.ics";
const outboundToken = (): string => randomBytes(32).toString("base64url");

type RoomDef = { slug: string; name: string; description: string; sortOrder: number };

const ROOMS: RoomDef[] = [
  { slug: "room-1", name: "Room 1 — Forest View & Fireplace", description: "Standard room (identical to 2–4).", sortOrder: 1 },
  { slug: "room-2", name: "Room 2 — Balcony & Mountain View", description: "Standard room (identical to 1, 3, 4).", sortOrder: 2 },
  { slug: "room-3", name: "Room 3 — Cozy Forest Alpine", description: "Standard room (identical to 1, 2, 4).", sortOrder: 3 },
  { slug: "room-4", name: "Room 4 — Scenic Mountain", description: "Standard room (identical to 1–3).", sortOrder: 4 },
  { slug: "room-5", name: "Room 5 — Private Bath & Entrance", description: "Distinct: private bathroom, own entrance. Never in the 2BR Suite pool.", sortOrder: 5 },
];

type ListingDef = {
  platform: Platform;
  kind: ListingKind;
  name: string;
  mode: AllocationMode;
  units?: number;
  roomSlugs: string[];
};

const LISTINGS: ListingDef[] = [
  { platform: "AIRBNB", kind: "AIRBNB_INDIVIDUAL", name: "Woodside #1 (Forest View & Fireplace)", mode: "FIXED", roomSlugs: ["room-1"] },
  { platform: "AIRBNB", kind: "AIRBNB_INDIVIDUAL", name: "Woodside #2 (Balcony & Mountain View)", mode: "FIXED", roomSlugs: ["room-2"] },
  { platform: "AIRBNB", kind: "AIRBNB_INDIVIDUAL", name: "Woodside #3 (Cozy Forest Alpine)", mode: "FIXED", roomSlugs: ["room-3"] },
  { platform: "AIRBNB", kind: "AIRBNB_INDIVIDUAL", name: "Woodside #4 (Scenic Mountain)", mode: "FIXED", roomSlugs: ["room-4"] },
  { platform: "AIRBNB", kind: "AIRBNB_INDIVIDUAL", name: "Woodside #5 (Private Bath & Entrance)", mode: "FIXED", roomSlugs: ["room-5"] },
  { platform: "AIRBNB", kind: "AIRBNB_COMBINED", name: "Entire 5BR Lodge", mode: "FIXED", roomSlugs: ["room-1", "room-2", "room-3", "room-4", "room-5"] },
  {
    platform: "AIRBNB",
    kind: "AIRBNB_COMBINED",
    name: "2-Bedroom Family Suite",
    mode: "POOL",
    units: 2,
    roomSlugs: ["room-1", "room-2", "room-3", "room-4"], // candidate pool; never room-5
  },
  { platform: "BOOKING", kind: "BOOKING_ROOMTYPE", name: "Upper Chalet – Room 1", mode: "FIXED", roomSlugs: ["room-1"] },
  { platform: "BOOKING", kind: "BOOKING_ROOMTYPE", name: "Upper Chalet – Room 2", mode: "FIXED", roomSlugs: ["room-2"] },
  { platform: "BOOKING", kind: "BOOKING_ROOMTYPE", name: "Upper Chalet – Room 3", mode: "FIXED", roomSlugs: ["room-3"] },
  { platform: "BOOKING", kind: "BOOKING_ROOMTYPE", name: "Upper Chalet – Room 4", mode: "FIXED", roomSlugs: ["room-4"] },
  { platform: "BOOKING", kind: "BOOKING_ROOMTYPE", name: "Woodside Ground Suite with Private Bathroom", mode: "FIXED", roomSlugs: ["room-5"] },
];

async function main(): Promise<void> {
  await prisma.propertyConfig.upsert({
    where: { id: "singleton" },
    update: {},
    create: { id: "singleton", name: "Cottage Woodside", timezone: "Asia/Tbilisi" },
  });

  const roomIdBySlug = new Map<string, string>();
  for (const r of ROOMS) {
    const row = await prisma.room.upsert({
      where: { slug: r.slug },
      update: { name: r.name, description: r.description, sortOrder: r.sortOrder },
      create: r,
    });
    roomIdBySlug.set(r.slug, row.id);
  }

  const sealed = seal(PLACEHOLDER_URL);
  const urlFields = {
    icalImportUrlEnc: sealed.enc,
    icalImportUrlIv: sealed.iv,
    icalImportUrlTag: sealed.tag,
    icalImportUrlHint: maskUrl(PLACEHOLDER_URL),
  };

  for (const l of LISTINGS) {
    const existing = await prisma.listingMapping.findUnique({
      where: { platform_listingName: { platform: l.platform, listingName: l.name } },
    });

    const listing = existing
      ? await prisma.listingMapping.update({
          where: { id: existing.id },
          data: { kind: l.kind, allocationMode: l.mode, poolUnitsPerBooking: l.units ?? null },
        })
      : await prisma.listingMapping.create({
          data: {
            platform: l.platform,
            kind: l.kind,
            listingName: l.name,
            allocationMode: l.mode,
            poolUnitsPerBooking: l.units ?? null,
            outboundToken: outboundToken(),
            ...urlFields,
          },
        });

    const roomIds = l.roomSlugs.map((s) => {
      const id = roomIdBySlug.get(s);
      if (!id) throw new Error(`seed: unknown room slug ${s}`);
      return id;
    });

    await prisma.listingRoom.deleteMany({ where: { listingId: listing.id } });
    await prisma.listingRoom.createMany({
      data: roomIds.map((roomId) => ({ listingId: listing.id, roomId })),
    });

    await prisma.feedState.upsert({
      where: { listingId: listing.id },
      update: {},
      create: { listingId: listing.id },
    });
  }

  const email = process.env.ADMIN_EMAIL;
  const passwordHash = process.env.ADMIN_PASSWORD_HASH;
  if (email && passwordHash && !passwordHash.startsWith("replace-")) {
    await prisma.appUser.upsert({
      where: { email },
      update: { passwordHash, isActive: true },
      create: { email, passwordHash, displayName: "Admin" },
    });
    console.log(`seed: admin user ${email} ready`);
  } else {
    console.log("seed: ADMIN_EMAIL / ADMIN_PASSWORD_HASH not set — skipped admin user");
  }

  console.log("seed: complete — 1 property, 5 rooms, 12 listings");
}

main()
  .then(() => prisma.$disconnect())
  .catch(async (err) => {
    console.error(err);
    await prisma.$disconnect();
    process.exit(1);
  });
