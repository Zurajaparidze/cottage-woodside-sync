import { NextResponse, type NextRequest } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireApiUser, isAuthFailure } from "@/lib/session";
import { open as unsealUrl } from "@/lib/crypto";
import { fetchIcal } from "@/lib/net/fetchIcal";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** Server-fetches the source feed so the operator can inspect it. The URL itself is never returned. */
export async function GET(_req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const auth = await requireApiUser();
  if (isAuthFailure(auth)) return auth;
  const { id } = await ctx.params;

  const listing = await prisma.listingMapping.findUnique({
    where: { id },
    select: { icalImportUrlEnc: true, icalImportUrlIv: true, icalImportUrlTag: true, icalImportUrlHint: true },
  });
  if (!listing) return NextResponse.json({ error: "listing not found" }, { status: 404 });

  let url: string;
  try {
    url = unsealUrl({
      enc: listing.icalImportUrlEnc,
      iv: listing.icalImportUrlIv,
      tag: listing.icalImportUrlTag,
    });
  } catch {
    return NextResponse.json({ error: "stored feed URL could not be decrypted" }, { status: 500 });
  }

  const res = await fetchIcal(url, {});
  if (res.status !== "ok") {
    return NextResponse.json({ error: res.error ?? "fetch failed", httpStatus: res.httpStatus ?? null }, { status: 502 });
  }

  return NextResponse.json({
    urlHint: listing.icalImportUrlHint,
    httpStatus: res.httpStatus ?? 200,
    fetchedAt: new Date().toISOString(),
    bytes: res.body?.length ?? 0,
    body: res.body ?? "",
  });
}
