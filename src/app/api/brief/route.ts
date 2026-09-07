import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireApiUser, isAuthFailure } from "@/lib/session";
import { getLatestBrief } from "@/domain/brief";

export const dynamic = "force-dynamic";

export async function GET() {
  const auth = await requireApiUser();
  if (isAuthFailure(auth)) return auth;
  return NextResponse.json({ brief: await getLatestBrief(prisma) });
}
