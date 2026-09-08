import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import type { Platform } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { requireApiUser, isAuthFailure } from "@/lib/session";
import { toDbDate } from "@/lib/dates";

export const dynamic = "force-dynamic";
const ISO = /^\d{4}-\d{2}-\d{2}$/;
const PLATFORMS = ["AIRBNB", "BOOKING"] as const satisfies readonly Platform[];

interface PlatformPrices {
  currency: string;
  base: { id: string; amountMinor: number; note: string | null } | null;
  overrides: { id: string; amountMinor: number; startDate: string; endDate: string; note: string | null }[];
}

export async function GET() {
  const auth = await requireApiUser();
  if (isAuthFailure(auth)) return auth;

  const [cfg, rooms] = await Promise.all([
    prisma.propertyConfig.findFirst({ select: { currency: true, airbnbCurrency: true, bookingCurrency: true } }),
    prisma.room.findMany({ orderBy: { sortOrder: "asc" }, include: { prices: { orderBy: { updatedAt: "desc" } } } }),
  ]);
  const airbnbCurrency = cfg?.airbnbCurrency ?? "USD";
  const bookingCurrency = cfg?.bookingCurrency ?? "GEL";
  const platformCurrency: Record<Platform, string> = { AIRBNB: airbnbCurrency, BOOKING: bookingCurrency };

  return NextResponse.json({
    currency: cfg?.currency ?? "USD",
    airbnbCurrency,
    bookingCurrency,
    rooms: rooms.map((r) => {
      const platforms = {} as Record<Platform, PlatformPrices>;
      for (const p of PLATFORMS) {
        const forP = r.prices.filter((row) => row.platform === p);
        const base = forP.find((row) => row.startDate === null && row.endDate === null) ?? null;
        platforms[p] = {
          currency: base?.currency ?? platformCurrency[p],
          base: base ? { id: base.id, amountMinor: base.amountMinor, note: base.note } : null,
          overrides: forP
            .filter((row) => row.startDate !== null && row.endDate !== null)
            .map((row) => ({
              id: row.id,
              amountMinor: row.amountMinor,
              startDate: row.startDate!.toISOString().slice(0, 10),
              endDate: row.endDate!.toISOString().slice(0, 10),
              note: row.note,
            })),
        };
      }
      return { id: r.id, name: r.name, platforms };
    }),
  });
}

const createSchema = z
  .object({
    roomId: z.string().min(1),
    platform: z.enum(["AIRBNB", "BOOKING"]),
    amountMinor: z
      .number({ invalid_type_error: "amount must be a number" })
      .int("amount must be a whole number of minor units")
      .min(1, "amount must be greater than zero")
      .max(100_000_00, "amount is too large"),
    startDate: z.string().regex(ISO).nullable().optional(),
    endDate: z.string().regex(ISO).nullable().optional(),
    note: z.string().max(300).optional(),
  })
  .refine((b) => (b.startDate == null) === (b.endDate == null), "startDate and endDate must both be set or both be null")
  .refine((b) => b.startDate == null || b.endDate == null || b.endDate > b.startDate, "the To date must be after the From date");

export async function POST(req: NextRequest) {
  const auth = await requireApiUser();
  if (isAuthFailure(auth)) return auth;

  let body: z.infer<typeof createSchema>;
  try {
    body = createSchema.parse(await req.json());
  } catch (err) {
    // return a readable string (apiFetch shows it verbatim), not a raw ZodError issue list
    const msg = err instanceof z.ZodError ? (err.issues[0]?.message ?? "invalid request body") : "invalid request body";
    return NextResponse.json({ error: msg }, { status: 400 });
  }

  const room = await prisma.room.findUnique({ where: { id: body.roomId }, select: { id: true } });
  if (!room) return NextResponse.json({ error: "room not found" }, { status: 404 });

  const cfg = await prisma.propertyConfig.findFirst({ select: { airbnbCurrency: true, bookingCurrency: true } });
  const currency = body.platform === "AIRBNB" ? (cfg?.airbnbCurrency ?? "USD") : (cfg?.bookingCurrency ?? "GEL");

  const isBase = body.startDate == null;
  // one BASE per (room, platform) — upsert it rather than stacking
  if (isBase) {
    const existing = await prisma.roomPrice.findFirst({
      where: { roomId: body.roomId, platform: body.platform, startDate: null, endDate: null },
    });
    const price = existing
      ? await prisma.roomPrice.update({
          where: { id: existing.id },
          data: { amountMinor: body.amountMinor, currency, note: body.note ?? null },
        })
      : await prisma.roomPrice.create({
          data: { roomId: body.roomId, platform: body.platform, currency, amountMinor: body.amountMinor, note: body.note ?? null },
        });
    return NextResponse.json({ price: { id: price.id } }, { status: existing ? 200 : 201 });
  }

  const price = await prisma.roomPrice.create({
    data: {
      roomId: body.roomId,
      platform: body.platform,
      currency,
      amountMinor: body.amountMinor,
      startDate: toDbDate(body.startDate!),
      endDate: toDbDate(body.endDate!),
      note: body.note ?? null,
    },
  });
  return NextResponse.json({ price: { id: price.id } }, { status: 201 });
}
