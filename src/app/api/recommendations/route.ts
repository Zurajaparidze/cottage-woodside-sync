import { NextResponse, type NextRequest } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireApiUser, isAuthFailure } from "@/lib/session";
import { isoFromDb } from "@/lib/dates";
import { formatMoney } from "@/domain/revenue/money";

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

  const money = (m: number | null) => (m == null ? null : formatMoney(m, currency));

  return NextResponse.json({
    currency,
    recommendations: rows.map((r) => ({
      id: r.id,
      detector: r.detector,
      kind: r.kind,
      status: r.status,
      roomName: r.roomName,
      stayDateStart: isoFromDb(r.stayDateStart),
      stayDateEnd: isoFromDb(r.stayDateEnd),
      currentAmountMinor: r.currentAmountMinor,
      currentLabel: r.currentAmountMinor != null ? formatMoney(r.currentAmountMinor, currency) : "not set",
      recommendedMinMinor: r.recommendedMinMinor,
      recommendedMaxMinor: r.recommendedMaxMinor,
      recommendedLabel:
        r.recommendedMinMinor != null && r.recommendedMaxMinor != null
          ? `${money(r.recommendedMinMinor)}–${money(r.recommendedMaxMinor)}`
          : `Estimate unavailable${r.estimateUnavailableReason ? ` — ${r.estimateUnavailableReason}` : ""}`,
      confidence: r.confidence,
      confidenceScore: r.confidenceScore,
      reasons: r.reasons,
      signals: r.signals,
      impactMaxLabel: r.impactMaxMinor != null ? `up to ${money(r.impactMaxMinor)}` : null,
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
