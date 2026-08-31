import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireApiUser, isAuthFailure } from "@/lib/session";
import { finalizeCanonical } from "@/domain/canonical/finalize";

export const dynamic = "force-dynamic";

const schema = z.object({
  status: z.enum(["OPEN", "ACKNOWLEDGED", "RESOLVED"]),
  note: z.string().max(500).optional(),
});

export async function PATCH(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const auth = await requireApiUser();
  if (isAuthFailure(auth)) return auth;
  const { id } = await ctx.params;

  let body: z.infer<typeof schema>;
  try {
    body = schema.parse(await req.json());
  } catch {
    return NextResponse.json({ error: "invalid body" }, { status: 400 });
  }

  const existing = await prisma.conflict.findUnique({ where: { id }, select: { roomId: true } });
  if (!existing) return NextResponse.json({ error: "conflict not found" }, { status: 404 });

  const conflict = await prisma.conflict.update({
    where: { id },
    data: {
      status: body.status,
      note: body.note ?? undefined,
      resolvedAt: body.status === "RESOLVED" ? new Date() : null,
    },
  });

  // Recompute so conflictWidensBlocks releases the widened dates once resolved.
  const finalize = await finalizeCanonical(prisma, [existing.roomId]);
  return NextResponse.json({ conflict, finalize });
}
