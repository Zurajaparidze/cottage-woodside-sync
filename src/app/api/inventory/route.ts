import { NextResponse, type NextRequest } from "next/server";
import { prisma } from "@/lib/prisma";
import { shiftIso, todayIso } from "@/lib/dates";
import { requireApiUser, isAuthFailure } from "@/lib/session";
import { buildInventory } from "@/domain/inventory";

export const dynamic = "force-dynamic";

const ISO_RE = /^\d{4}-\d{2}-\d{2}$/;

/** Per-day sellable-room count across the property, for the inventory calendar view. */
export async function GET(req: NextRequest) {
  const auth = await requireApiUser();
  if (isAuthFailure(auth)) return auth;

  const cfg = await prisma.propertyConfig.findFirst();
  const tz = cfg?.timezone ?? "Asia/Tbilisi";

  const sp = req.nextUrl.searchParams;
  const from = sp.get("from") ?? todayIso(tz);
  const to = sp.get("to") ?? shiftIso(from, 31);
  if (!ISO_RE.test(from) || !ISO_RE.test(to) || to <= from) {
    return NextResponse.json({ error: "invalid from/to (YYYY-MM-DD, to > from)" }, { status: 400 });
  }

  return NextResponse.json(await buildInventory(prisma, { from, to }));
}
