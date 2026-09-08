import { NextResponse, type NextRequest } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireApiUser, isAuthFailure } from "@/lib/session";
import { isoFromDb } from "@/lib/dates";
import type { Platform } from "@prisma/client";
import { formatMoney } from "@/domain/revenue/money";

const platformLabel = (p: Platform): string => (p === "AIRBNB" ? "Airbnb" : "Booking.com");

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const auth = await requireApiUser();
  if (isAuthFailure(auth)) return auth;

  const scope = req.nextUrl.searchParams.get("status") ?? "open";
  const now = new Date();
  const where =
    scope === "all"
      ? {}
      : scope === "open"
        ? { status: "PENDING" as const, expiresAt: { gt: now } }
        : { status: scope.toUpperCase() as "PENDING" | "APPROVED" | "DISMISSED" | "APPLIED_EXTERNALLY" };

  const cfg = await prisma.propertyConfig.findFirst({ select: { currency: true } });
  const currency = cfg?.currency ?? "USD";

  const rows = await prisma.recommendation.findMany({
    where,
    orderBy: [{ confidenceScore: "desc" }, { stayDateStart: "asc" }],
    take: 200,
    include: { actions: { orderBy: { createdAt: "asc" } } },
  });

  // Every money label carries its own recommendation's currency + platform —
  // an Airbnb (USD) figure is never rendered with a Booking.com (GEL) currency.
  const currentLabel = (r: (typeof rows)[number]): string => {
    if (r.currentAmountMinor != null && r.currency != null && r.platform != null) {
      return `${formatMoney(r.currentAmountMinor, r.currency)} on ${platformLabel(r.platform)}`;
    }
    return r.platform ? `not set on ${platformLabel(r.platform)}` : "not set on Airbnb or Booking.com";
  };
  const recommendedLabel = (r: (typeof rows)[number]): string => {
    if (r.recommendedMinMinor != null && r.recommendedMaxMinor != null && r.currency != null && r.platform != null) {
      return `${formatMoney(r.recommendedMinMinor, r.currency)}–${formatMoney(r.recommendedMaxMinor, r.currency)} on ${platformLabel(r.platform)}`;
    }
    return `Estimate unavailable${r.estimateUnavailableReason ? ` — ${r.estimateUnavailableReason}` : ""}`;
  };

  return NextResponse.json({
    currency,
    recommendations: rows.map((r) => ({
      id: r.id,
      detector: r.detector,
      kind: r.kind,
      status: r.status,
      platform: r.platform,
      currency: r.currency,
      roomName: r.roomName,
      stayDateStart: isoFromDb(r.stayDateStart),
      stayDateEnd: isoFromDb(r.stayDateEnd),
      currentAmountMinor: r.currentAmountMinor,
      currentLabel: currentLabel(r),
      recommendedMinMinor: r.recommendedMinMinor,
      recommendedMaxMinor: r.recommendedMaxMinor,
      recommendedLabel: recommendedLabel(r),
      confidence: r.confidence,
      confidenceScore: r.confidenceScore,
      reasons: r.reasons,
      signals: r.signals,
      impactMaxLabel:
        r.impactMaxMinor != null && r.currency != null
          ? `up to ${formatMoney(r.impactMaxMinor, r.currency)}${r.platform ? ` on ${platformLabel(r.platform)}` : ""}`
          : null,
      impactDisclaimer: r.impactDisclaimer,
      generatedAt: r.generatedAt,
      expiresAt: r.expiresAt,
      history: r.actions.map((a) => ({
        kind: a.kind,
        note: a.note,
        actorEmail: a.actorEmail,
        at: a.createdAt,
      })),
    })),
  });
}
