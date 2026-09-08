import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireApiUser, isAuthFailure } from "@/lib/session";
import { listCompetitors } from "@/domain/market";

export const dynamic = "force-dynamic";

const zodMessage = (err: unknown): string =>
  err instanceof z.ZodError ? (err.issues[0]?.message ?? "invalid request body") : "invalid request body";

export async function GET() {
  const auth = await requireApiUser();
  if (isAuthFailure(auth)) return auth;
  return NextResponse.json({ competitors: await listCompetitors(prisma) });
}

// A curated competitor. Every field is admin-entered — there is no automated
// collection anywhere in this feature.
const competitorSchema = z.object({
  name: z.string().min(1, "name is required").max(160),
  sourceUrl: z.string().url("source URL must be a valid URL").max(500).nullable().optional(),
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

export async function POST(req: NextRequest) {
  const auth = await requireApiUser();
  if (isAuthFailure(auth)) return auth;

  let body: z.infer<typeof competitorSchema>;
  try {
    body = competitorSchema.parse(await req.json());
  } catch (err) {
    return NextResponse.json({ error: zodMessage(err) }, { status: 400 });
  }

  const competitor = await prisma.competitor.create({
    data: {
      name: body.name,
      sourceUrl: body.sourceUrl ?? null,
      sourceNote: body.sourceNote ?? null,
      locationNote: body.locationNote ?? null,
      distanceKm: body.distanceKm ?? null,
      propertyType: body.propertyType ?? null,
      bedrooms: body.bedrooms ?? null,
      capacity: body.capacity ?? null,
      amenities: body.amenities ?? [],
      rating: body.rating ?? null,
      reviewCount: body.reviewCount ?? null,
      priceSegment: body.priceSegment ?? null,
      tier: body.tier ?? "SECONDARY",
      enabled: body.enabled ?? true,
      pinned: body.pinned ?? false,
      manualPriority: body.manualPriority ?? 0,
    },
  });
  return NextResponse.json({ competitor: { id: competitor.id } }, { status: 201 });
}
