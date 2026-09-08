import type { Platform, PrismaClient, Recommendation, RecommendationActionKind } from "@prisma/client";
import { DateTime } from "luxon";
import { isoFromDb } from "@/lib/dates";
import { RECOMMENDATION_TTL_HOURS } from "./config";
import { formatMoney } from "./money";

const platformLabel = (p: Platform): string => (p === "AIRBNB" ? "Airbnb" : "Booking.com");

export type RecommendationAction = "approve" | "dismiss" | "mark_applied" | "reopen";

export class RecommendationTransitionError extends Error {
  status = 409;
}

const dateLabel = (startIso: string, endIso: string): string => {
  const s = DateTime.fromISO(startIso, { zone: "utc" });
  const eLast = DateTime.fromISO(endIso, { zone: "utc" }).minus({ days: 1 });
  return s.hasSame(eLast, "day") ? s.toFormat("d LLL yyyy") : `${s.toFormat("d LLL")} – ${eLast.toFormat("d LLL yyyy")}`;
};

/**
 * Human-readable, copyable instruction shown after approval. Scoped to ONE
 * platform (the recommendation's) and its own currency — an Airbnb (USD)
 * instruction and a Booking.com (GEL) instruction are separate. Never claims the
 * platform was changed.
 */
export function copyInstruction(rec: Recommendation): string {
  const label = dateLabel(isoFromDb(rec.stayDateStart), isoFromDb(rec.stayDateEnd));
  const room = rec.roomName ?? "the property";
  const where = rec.platform ? platformLabel(rec.platform) : null;

  if (rec.kind === "INVESTIGATE") {
    return `Review ${room}${where ? ` ${where}` : ""} pricing for ${label}. ${rec.reasons[0] ?? ""}`.trim();
  }

  const range =
    rec.recommendedMinMinor != null && rec.recommendedMaxMinor != null && rec.currency != null
      ? `${formatMoney(rec.recommendedMinMinor, rec.currency)}–${formatMoney(rec.recommendedMaxMinor, rec.currency)}`
      : "the reviewed range";

  if (where) {
    return `Set ${room} price for ${label} to ${range} on ${where}. Enter it manually in the ${where} extranet — nothing is pushed automatically.`;
  }
  return `Set ${room} price for ${label}. No price is on record for Airbnb or Booking.com — enter one manually in each extranet — nothing is pushed automatically.`;
}

const NEXT: Record<RecommendationAction, { from: Recommendation["status"][]; to: Recommendation["status"]; kind: RecommendationActionKind }> = {
  approve: { from: ["PENDING"], to: "APPROVED", kind: "APPROVED" },
  dismiss: { from: ["PENDING"], to: "DISMISSED", kind: "DISMISSED" },
  mark_applied: { from: ["APPROVED"], to: "APPLIED_EXTERNALLY", kind: "MARKED_APPLIED" },
  reopen: { from: ["APPROVED", "DISMISSED", "APPLIED_EXTERNALLY"], to: "PENDING", kind: "REOPENED" },
};

/**
 * Apply a single state transition + write the audit-log row. Throws
 * RecommendationTransitionError (409) for a disallowed transition.
 */
export async function transitionRecommendation(
  prisma: PrismaClient,
  id: string,
  action: RecommendationAction,
  actor: { userId?: string | null; email?: string | null },
  note?: string,
): Promise<{ recommendation: Recommendation; instruction: string | null }> {
  const rec = await prisma.recommendation.findUnique({ where: { id } });
  if (!rec) throw Object.assign(new RecommendationTransitionError("recommendation not found"), { status: 404 });

  const rule = NEXT[action];
  if (!rule.from.includes(rec.status)) {
    throw new RecommendationTransitionError(
      `cannot ${action} a ${rec.status} recommendation` + (action !== "reopen" ? " — reopen it first" : ""),
    );
  }

  const [updated] = await prisma.$transaction([
    prisma.recommendation.update({
      where: { id },
      data: {
        status: rule.to,
        ...(action === "reopen"
          ? { expiresAt: new Date(Date.now() + RECOMMENDATION_TTL_HOURS * 3_600_000) }
          : {}),
      },
    }),
    prisma.recommendationAction.create({
      data: {
        recommendationId: id,
        kind: rule.kind,
        note: note?.slice(0, 500) ?? null,
        actorUserId: actor.userId ?? null,
        actorEmail: actor.email ?? null,
      },
    }),
  ]);

  return { recommendation: updated, instruction: action === "approve" ? copyInstruction(updated) : null };
}
