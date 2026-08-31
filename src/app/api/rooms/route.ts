import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireApiUser, isAuthFailure } from "@/lib/session";

export const dynamic = "force-dynamic";

export async function GET() {
  const auth = await requireApiUser();
  if (isAuthFailure(auth)) return auth;

  const rooms = await prisma.room.findMany({
    orderBy: { sortOrder: "asc" },
    include: {
      listingRooms: {
        include: {
          listing: { select: { id: true, platform: true, listingName: true, allocationMode: true } },
        },
      },
    },
  });

  return NextResponse.json({
    rooms: rooms.map((r) => ({
      id: r.id,
      name: r.name,
      slug: r.slug,
      description: r.description,
      sortOrder: r.sortOrder,
      listings: r.listingRooms.map((lr) => ({
        id: lr.listing.id,
        platform: lr.listing.platform,
        name: lr.listing.listingName,
        allocationMode: lr.listing.allocationMode,
      })),
    })),
  });
}

const createSchema = z.object({
  name: z.string().min(1).max(120),
  slug: z
    .string()
    .min(1)
    .max(60)
    .regex(/^[a-z0-9-]+$/, "lowercase letters, digits and hyphens only"),
  description: z.string().max(400).optional(),
  sortOrder: z.number().int().optional(),
});

export async function POST(req: NextRequest) {
  const auth = await requireApiUser();
  if (isAuthFailure(auth)) return auth;

  let body: z.infer<typeof createSchema>;
  try {
    body = createSchema.parse(await req.json());
  } catch (err) {
    return NextResponse.json({ error: err instanceof z.ZodError ? err.issues : "invalid body" }, { status: 400 });
  }

  const existing = await prisma.room.findUnique({ where: { slug: body.slug } });
  if (existing) return NextResponse.json({ error: "slug already in use" }, { status: 409 });

  const count = await prisma.room.count();
  const room = await prisma.room.create({
    data: {
      name: body.name,
      slug: body.slug,
      description: body.description ?? null,
      sortOrder: body.sortOrder ?? count + 1,
    },
  });
  return NextResponse.json({ room }, { status: 201 });
}
