import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { getSession } from "@/lib/session";
import { transitionRecommendation, RecommendationTransitionError } from "@/domain/revenue/approve";

export const dynamic = "force-dynamic";

const schema = z.object({
  action: z.enum(["approve", "dismiss", "mark_applied", "reopen"]),
  note: z.string().max(500).optional(),
});

export async function PATCH(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const s = await getSession();
  if (!s.userId) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const { id } = await ctx.params;

  let body: z.infer<typeof schema>;
  try {
    body = schema.parse(await req.json());
  } catch {
    return NextResponse.json({ error: "invalid body" }, { status: 400 });
  }

  try {
    const { recommendation, instruction } = await transitionRecommendation(
      prisma,
      id,
      body.action,
      { userId: s.userId, email: s.email },
      body.note,
    );
    return NextResponse.json({ recommendation: { id: recommendation.id, status: recommendation.status }, instruction });
  } catch (err) {
    if (err instanceof RecommendationTransitionError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    throw err;
  }
}
