import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { getSession } from "@/lib/session";
import { transitionRecommendation, RecommendationTransitionError } from "@/domain/revenue/approve";

export const dynamic = "force-dynamic";

const schema = z.object({
  ids: z.array(z.string().min(1)).min(1).max(100),
  action: z.enum(["approve", "dismiss"]),
  note: z.string().max(500).optional(),
});

export async function POST(req: NextRequest) {
  const s = await getSession();
  if (!s.userId) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  let body: z.infer<typeof schema>;
  try {
    body = schema.parse(await req.json());
  } catch {
    return NextResponse.json({ error: "invalid body" }, { status: 400 });
  }

  const actor = { userId: s.userId, email: s.email };
  const results: { id: string; ok: boolean; status?: string; error?: string }[] = [];
  for (const id of [...new Set(body.ids)]) {
    try {
      const { recommendation } = await transitionRecommendation(prisma, id, body.action, actor, body.note);
      results.push({ id, ok: true, status: recommendation.status });
    } catch (err) {
      results.push({
        id,
        ok: false,
        error: err instanceof RecommendationTransitionError ? err.message : "failed",
      });
    }
  }

  return NextResponse.json({
    applied: results.filter((r) => r.ok).length,
    skipped: results.filter((r) => !r.ok).length,
    results,
  });
}
