import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireApiUser, isAuthFailure } from "@/lib/session";
import { buildOverview } from "@/domain/overview";

export const dynamic = "force-dynamic";

export async function GET() {
  const auth = await requireApiUser();
  if (isAuthFailure(auth)) return auth;
  return NextResponse.json(await buildOverview(prisma));
}
