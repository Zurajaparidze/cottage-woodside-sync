import { randomBytes } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireApiUser, isAuthFailure } from "@/lib/session";

export const dynamic = "force-dynamic";

async function singleton() {
  return (
    (await prisma.propertyConfig.findFirst()) ??
    (await prisma.propertyConfig.create({ data: { id: "singleton", name: "Cottage Woodside" } }))
  );
}

export async function GET() {
  const auth = await requireApiUser();
  if (isAuthFailure(auth)) return auth;
  return NextResponse.json({ config: await singleton() });
}

const schema = z.object({
  name: z.string().min(1).max(120).optional(),
  timezone: z.string().min(1).max(64).optional(),
  pollIntervalSeconds: z.number().int().min(60).max(3600).optional(),
  minStayDefault: z.number().int().min(1).max(365).nullable().optional(),
  bufferDaysBefore: z.number().int().min(0).max(30).optional(),
  bufferDaysAfter: z.number().int().min(0).max(30).optional(),
  noSyncAlertMinutes: z.number().int().min(5).max(1440).optional(),
  conflictWidensBlocks: z.boolean().optional(),
  unknownStatusBlocks: z.boolean().optional(),
  poolAutoReallocateProvisional: z.boolean().optional(),
  truncatedFeedDropPct: z.number().int().min(10).max(95).optional(),
  outboundSyncEnabled: z.boolean().optional(),
  // "Generate" and "Rotate" are the same action: true always overwrites the
  // current value with a fresh token, which immediately invalidates the old
  // shared link (there is no separate enable/disable flag).
  rotatePublicCalendarToken: z.boolean().optional(),
});

export async function PATCH(req: NextRequest) {
  const auth = await requireApiUser();
  if (isAuthFailure(auth)) return auth;

  let body: z.infer<typeof schema>;
  try {
    body = schema.parse(await req.json());
  } catch (err) {
    return NextResponse.json({ error: err instanceof z.ZodError ? err.issues : "invalid body" }, { status: 400 });
  }

  if (body.timezone && !isValidTimezone(body.timezone)) {
    return NextResponse.json({ error: "unknown IANA timezone" }, { status: 400 });
  }

  const { rotatePublicCalendarToken, ...rest } = body;
  const data: typeof rest & { publicCalendarToken?: string } = { ...rest };
  if (rotatePublicCalendarToken) data.publicCalendarToken = randomBytes(32).toString("base64url");

  const cur = await singleton();
  const config = await prisma.propertyConfig.update({ where: { id: cur.id }, data });
  return NextResponse.json({ config });
}

function isValidTimezone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}
