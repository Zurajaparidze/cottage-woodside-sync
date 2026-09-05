import { timingSafeEqual } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { env } from "@/lib/env";
import { prisma } from "@/lib/prisma";
import { runSyncPass } from "@/domain/ingest/runSyncPass";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

const bodySchema = z
  .object({ listingIds: z.array(z.string()).min(1).optional() })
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

  let listingIds: string[] | undefined;
  try {
    // Don't gate on the content-length header: a bodyless POST can still
    // arrive with "Content-Length: 0" (e.g. added by an intermediate proxy),
    // and that header string is truthy even though there is nothing to parse.
    const text = await req.text();
    const raw = text.length > 0 ? JSON.parse(text) : undefined;
    listingIds = bodySchema.parse(raw)?.listingIds;
  } catch {
    return NextResponse.json({ error: "invalid body" }, { status: 400 });
  }

  const result = await runSyncPass(prisma, { trigger: "CRON", listingIds });
  return NextResponse.json(result, { status: result.ran ? 200 : 409 });
}
