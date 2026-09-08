import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { PrismaClient } from "@prisma/client";
import { seal, maskUrl } from "@/lib/crypto";
import type { FetchIcalResult } from "@/lib/net/fetchIcal";

export const TEST_DB_URL = process.env.TEST_DATABASE_URL;
export const hasTestDb = Boolean(TEST_DB_URL);

export function testPrisma(): PrismaClient {
  return new PrismaClient({ datasourceUrl: TEST_DB_URL, log: ["error"] });
}

export function fixture(name: string): string {
  return readFileSync(fileURLToPath(new URL(`../fixtures/${name}`, import.meta.url)), "utf8");
}

/** A fetchImpl (for runFeedSync deps) that always returns one fixed result. */
export function boundFixtureFetch(result: FetchIcalResult) {
  return async (): Promise<FetchIcalResult> => result;
}

/** A fetchImpl that returns each result in turn (repeating the last one). */
export function sequenceFetch(results: FetchIcalResult[]) {
  let i = 0;
  return async (): Promise<FetchIcalResult> => results[Math.min(i++, results.length - 1)]!;
}

/** Build an "ok" FetchIcalResult from raw iCal text. */
export function okBody(body: string): FetchIcalResult {
  return { status: "ok", body, etag: null, lastModified: null, httpStatus: 200 };
}

export function errorResult(error: string): FetchIcalResult {
  return { status: "error", error };
}

/** YYYY-MM-DD, `days` from today (UTC in tests). */
export function plusDays(days: number): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

const compact = (iso: string): string => iso.replace(/-/g, "");

/** A one-VEVENT calendar. */
export function icalWith(opts: {
  uid: string;
  start: string;
  end: string;
  summary?: string;
  status?: string;
  prodid?: string;
}): string {
  return [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    `PRODID:${opts.prodid ?? "-//Test//EN"}`,
    "BEGIN:VEVENT",
    `UID:${opts.uid}`,
    `DTSTART;VALUE=DATE:${compact(opts.start)}`,
    `DTEND;VALUE=DATE:${compact(opts.end)}`,
    `SUMMARY:${opts.summary ?? "Reserved"}`,
    ...(opts.status ? [`STATUS:${opts.status}`] : []),
    "END:VEVENT",
    "END:VCALENDAR",
  ].join("\n");
}

export async function resetDb(prisma: PrismaClient): Promise<void> {
  await prisma.$executeRawUnsafe(`
    TRUNCATE TABLE
      "SyncEvent","SyncRun","SyncLock","Notification","Conflict","AvailabilityBlock",
      "AvailabilitySnapshot","SnapshotRun",
      "RecommendationAction","Recommendation","DailyBrief","RoomPrice",
      "CompetitorPriceObservation","Competitor",
      "FeedFingerprint","Reservation","PooledAllocation","FeedState",
      "ListingRoom","ListingMapping","Room","PropertyConfig","AppUser"
    RESTART IDENTITY CASCADE
  `);
}

export interface SeededTopology {
  roomIds: Record<"room-1" | "room-2" | "room-3" | "room-4" | "room-5", string>;
  listingIds: Record<string, string>;
}

const ROOMS = [
  ["room-1", "Room 1", 1],
  ["room-2", "Room 2", 2],
  ["room-3", "Room 3", 3],
  ["room-4", "Room 4", 4],
  ["room-5", "Room 5", 5],
] as const;

type LDef = {
  key: string;
  platform: "AIRBNB" | "BOOKING";
  kind: "AIRBNB_INDIVIDUAL" | "AIRBNB_COMBINED" | "BOOKING_ROOMTYPE";
  mode: "FIXED" | "POOL";
  units?: number;
  rooms: string[];
};

const LISTINGS: LDef[] = [
  { key: "abnb-1", platform: "AIRBNB", kind: "AIRBNB_INDIVIDUAL", mode: "FIXED", rooms: ["room-1"] },
  { key: "abnb-2", platform: "AIRBNB", kind: "AIRBNB_INDIVIDUAL", mode: "FIXED", rooms: ["room-2"] },
  { key: "abnb-3", platform: "AIRBNB", kind: "AIRBNB_INDIVIDUAL", mode: "FIXED", rooms: ["room-3"] },
  { key: "abnb-4", platform: "AIRBNB", kind: "AIRBNB_INDIVIDUAL", mode: "FIXED", rooms: ["room-4"] },
  { key: "abnb-5", platform: "AIRBNB", kind: "AIRBNB_INDIVIDUAL", mode: "FIXED", rooms: ["room-5"] },
  { key: "abnb-lodge", platform: "AIRBNB", kind: "AIRBNB_COMBINED", mode: "FIXED", rooms: ["room-1", "room-2", "room-3", "room-4", "room-5"] },
  { key: "abnb-suite", platform: "AIRBNB", kind: "AIRBNB_COMBINED", mode: "POOL", units: 2, rooms: ["room-1", "room-2", "room-3", "room-4"] },
  { key: "bk-1", platform: "BOOKING", kind: "BOOKING_ROOMTYPE", mode: "FIXED", rooms: ["room-1"] },
  { key: "bk-2", platform: "BOOKING", kind: "BOOKING_ROOMTYPE", mode: "FIXED", rooms: ["room-2"] },
  { key: "bk-3", platform: "BOOKING", kind: "BOOKING_ROOMTYPE", mode: "FIXED", rooms: ["room-3"] },
  { key: "bk-4", platform: "BOOKING", kind: "BOOKING_ROOMTYPE", mode: "FIXED", rooms: ["room-4"] },
  { key: "bk-5", platform: "BOOKING", kind: "BOOKING_ROOMTYPE", mode: "FIXED", rooms: ["room-5"] },
];

export async function seedTopology(prisma: PrismaClient): Promise<SeededTopology> {
  await prisma.propertyConfig.create({
    data: {
      id: "singleton",
      name: "Test Property",
      timezone: "Asia/Tbilisi",
      pollIntervalSeconds: 180,
      // Exercise the normal (live) path by default; the paused-mode tests flip this off explicitly.
      outboundSyncEnabled: true,
    },
  });

  const roomIds = {} as SeededTopology["roomIds"];
  for (const [slug, name, sort] of ROOMS) {
    const r = await prisma.room.create({ data: { slug, name, sortOrder: sort } });
    roomIds[slug] = r.id;
  }

  const s = seal("https://www.airbnb.com/calendar/ical/placeholder.ics");
  const listingIds: Record<string, string> = {};
  let tokenN = 0;
  for (const l of LISTINGS) {
    const row = await prisma.listingMapping.create({
      data: {
        platform: l.platform,
        kind: l.kind,
        listingName: l.key,
        allocationMode: l.mode,
        poolUnitsPerBooking: l.units ?? null,
        outboundToken: `test-token-${tokenN++}`,
        icalImportUrlEnc: s.enc,
        icalImportUrlIv: s.iv,
        icalImportUrlTag: s.tag,
        icalImportUrlHint: maskUrl("https://www.airbnb.com/calendar/ical/placeholder.ics"),
        listingRooms: { create: l.rooms.map((slug) => ({ roomId: roomIds[slug as keyof typeof roomIds] })) },
        feedState: { create: {} },
      },
    });
    listingIds[l.key] = row.id;
  }

  return { roomIds, listingIds };
}
