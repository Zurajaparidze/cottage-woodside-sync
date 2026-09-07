import { timingSafeEqual } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { env } from "@/lib/env";
import { prisma } from "@/lib/prisma";
import { runRevenueEngine } from "@/domain/revenue/engine";
import { generateDailyBrief } from "@/domain/brief";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

// Same bearer-CRON_SECRET auth as /api/cron/sync and /api/cron/snapshot.
function authorised(req: NextRequest): boolean {
  const header = req.headers.get("authorization") ?? "";
  const provided = header.startsWith("Bearer ") ? header.slice(7) : "";
  const a = Buffer.from(provided);
  const b = Buffer.from(env.CRON_SECRET);
  return a.length === b.length && timingSafeEqual(a, b);
}

export async function POST(req: NextRequest) {
  if (!authorised(req)) return NextResponse.json({ error: "unauthorised" }, { status: 401 });

  const engine = await runRevenueEngine(prisma);
  const brief = await generateDailyBrief(prisma);

  return NextResponse.json({
    ok: true,
    engine: {
      opportunities: engine.opportunities,
      created: engine.created,
      updated: engine.updated,
      expired: engine.expired,
      rejected: engine.rejected.length,
      deferred: engine.deferred.map((d) => d.detector),
      limited: engine.limited.map((d) => d.detector),
    },
    brief: { date: brief.briefDate, status: brief.status, model: brief.model },
  });
}
