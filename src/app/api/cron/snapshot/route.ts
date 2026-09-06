import { timingSafeEqual } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { env } from "@/lib/env";
import { prisma } from "@/lib/prisma";
import { captureSnapshot } from "@/domain/analytics/snapshot";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

// Same auth pattern as /api/cron/sync: a constant-time bearer check on CRON_SECRET.
const bodySchema = z
  .object({ captureDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() })
  .strict()
  .optional();

function authorised(req: NextRequest): boolean {
  const header = req.headers.get("authorization") ?? "";
  const provided = header.startsWith("Bearer ") ? header.slice(7) : "";
  const a = Buffer.from(provided);
  const b = Buffer.from(env.CRON_SECRET);
  return a.length === b.length && timingSafeEqual(a, b);
}

export async function POST(req: NextRequest) {
  if (!authorised(req)) {
    return NextResponse.json({ error: "unauthorised" }, { status: 401 });
  }

  let captureDate: string | undefined;
  try {
    const text = await req.text();
    const raw = text.length > 0 ? JSON.parse(text) : undefined;
    captureDate = bodySchema.parse(raw)?.captureDate;
  } catch {
    return NextResponse.json({ error: "invalid body" }, { status: 400 });
  }

  const result = await captureSnapshot(prisma, {
    trigger: captureDate ? "BACKFILL" : "CRON",
    captureDate,
  });
  return NextResponse.json(result, { status: result.ok ? 200 : 500 });
}
