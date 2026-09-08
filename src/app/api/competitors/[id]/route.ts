import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireApiUser, isAuthFailure } from "@/lib/session";

export const dynamic = "force-dynamic";

const zodMessage = (err: unknown): string =>
  err instanceof z.ZodError ? (err.issues[0]?.message ?? "invalid request body") : "invalid request body";

// All fields optional — used for edits, and for the disable / pin / priority toggles.
const patchSchema = z.object({
  name: z.string().min(1).max(160).optional(),
  sourceUrl: z.string().url().max(500).nullable().optional(),
  sourceNote: z.string().max(400).nullable().optional(),
  locationNote: z.string().max(400).nullable().optional(),
  distanceKm: z.number().min(0).max(500).nullable().optional(),
  propertyType: z.string().max(60).nullable().optional(),
  bedrooms: z.number().int().min(0).max(50).nullable().optional(),
  capacity: z.number().int().min(0).max(200).nullable().optional(),
  amenities: z.array(z.string().min(1).max(40)).max(40).optional(),
  rating: z.number().min(0).max(5).nullable().optional(),
  reviewCount: z.number().int().min(0).max(1_000_000).nullable().optional(),
  priceSegment: z.enum(["BUDGET", "MID", "PREMIUM"]).nullable().optional(),
  tier: z.enum(["PRIMARY", "SECONDARY"]).optional(),
  enabled: z.boolean().optional(),
  pinned: z.boolean().optional(),
  manualPriority: z.number().int().min(-2).max(2).optional(),
});

export async function PATCH(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const auth = await requireApiUser();
  if (isAuthFailure(auth)) return auth;
  const { id } = await ctx.params;

  let body: z.infer<typeof patchSchema>;
  try {
    body = patchSchema.parse(await req.json());
  } catch (err) {
    return NextResponse.json({ error: zodMessage(err) }, { status: 400 });
  }

  const competitor = await prisma.competitor.update({ where: { id }, data: body }).catch(() => null);
  if (!competitor) return NextResponse.json({ error: "competitor not found" }, { status: 404 });
  return NextResponse.json({ competitor: { id: competitor.id, enabled: competitor.enabled, pinned: competitor.pinned } });
}

export async function DELETE(_req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const auth = await requireApiUser();
  if (isAuthFailure(auth)) return auth;
  const { id } = await ctx.params;
  // hard delete for a genuine mistake; the everyday "stop tracking" action is PATCH { enabled: false }
  await prisma.competitor.delete({ where: { id } }).catch(() => null);
  return NextResponse.json({ ok: true });
}
