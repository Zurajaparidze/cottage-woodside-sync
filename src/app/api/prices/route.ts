import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireApiUser, isAuthFailure } from "@/lib/session";
import { toDbDate } from "@/lib/dates";

export const dynamic = "force-dynamic";
const ISO = /^\d{4}-\d{2}-\d{2}$/;

export async function GET() {
  const auth = await requireApiUser();
  if (isAuthFailure(auth)) return auth;

  const [cfg, rooms] = await Promise.all([
    prisma.propertyConfig.findFirst({ select: { currency: true } }),
    prisma.room.findMany({ orderBy: { sortOrder: "asc" }, include: { prices: { orderBy: { updatedAt: "desc" } } } }),
  ]);

  return NextResponse.json({
    currency: cfg?.currency ?? "USD",
    rooms: rooms.map((r) => ({
      id: r.id,
      name: r.name,
      base: r.prices.find((p) => p.startDate === null && p.endDate === null)
        ? (() => {
            const b = r.prices.find((p) => p.startDate === null && p.endDate === null)!;
            return { id: b.id, amountMinor: b.amountMinor, note: b.note };
          })()
        : null,
      overrides: r.prices
        .filter((p) => p.startDate !== null && p.endDate !== null)
        .map((p) => ({
          id: p.id,
          amountMinor: p.amountMinor,
          startDate: p.startDate!.toISOString().slice(0, 10),
          endDate: p.endDate!.toISOString().slice(0, 10),
          note: p.note,
        })),
    })),
  });
}

const createSchema = z
  .object({
    roomId: z.string().min(1),
    amountMinor: z.number().int().min(0).max(100_000_00),
    startDate: z.string().regex(ISO).nullable().optional(),
    endDate: z.string().regex(ISO).nullable().optional(),
    note: z.string().max(300).optional(),
  })
  .refine((b) => (b.startDate == null) === (b.endDate == null), "startDate and endDate must both be set or both be null")
  .refine((b) => b.startDate == null || b.endDate == null || b.endDate > b.startDate, "endDate must be after startDate");

export async function POST(req: NextRequest) {
  const auth = await requireApiUser();
  if (isAuthFailure(auth)) return auth;

  let body: z.infer<typeof createSchema>;
  try {
    body = createSchema.parse(await req.json());
  } catch (err) {
    return NextResponse.json({ error: err instanceof z.ZodError ? err.issues : "invalid body" }, { status: 400 });
  }

  const room = await prisma.room.findUnique({ where: { id: body.roomId }, select: { id: true } });
  if (!room) return NextResponse.json({ error: "room not found" }, { status: 404 });

  const isBase = body.startDate == null;
  // one BASE per room — upsert it rather than stacking
  if (isBase) {
    const existing = await prisma.roomPrice.findFirst({
      where: { roomId: body.roomId, startDate: null, endDate: null },
    });
    const price = existing
      ? await prisma.roomPrice.update({ where: { id: existing.id }, data: { amountMinor: body.amountMinor, note: body.note ?? null } })
      : await prisma.roomPrice.create({ data: { roomId: body.roomId, amountMinor: body.amountMinor, note: body.note ?? null } });
    return NextResponse.json({ price: { id: price.id } }, { status: existing ? 200 : 201 });
  }

  const price = await prisma.roomPrice.create({
    data: {
      roomId: body.roomId,
      amountMinor: body.amountMinor,
      startDate: toDbDate(body.startDate!),
      endDate: toDbDate(body.endDate!),
      note: body.note ?? null,
    },
  });
  return NextResponse.json({ price: { id: price.id } }, { status: 201 });
}
