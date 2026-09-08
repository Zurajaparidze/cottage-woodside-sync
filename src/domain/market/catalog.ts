import type { Competitor, CompetitorPriceObservation, PrismaClient } from "@prisma/client";
import { isoFromDb } from "@/lib/dates";
import { scoreComparability } from "./scoring";
import type { ComparabilityBreakdown } from "./types";

export interface CompetitorObservationView {
  id: string;
  amountMinor: number;
  currency: string;
  observedOn: string; // YYYY-MM-DD
  note: string | null;
  loggedAtIso: string;
}

export interface CompetitorView {
  id: string;
  name: string;
  sourceUrl: string | null;
  sourceNote: string | null;
  locationNote: string | null;
  distanceKm: number | null;
  propertyType: string | null;
  bedrooms: number | null;
  capacity: number | null;
  amenities: string[];
  rating: number | null;
  reviewCount: number | null;
  priceSegment: string | null;
  tier: string;
  enabled: boolean;
  pinned: boolean;
  manualPriority: number;
  comparability: ComparabilityBreakdown;
  latestObservation: CompetitorObservationView | null;
  observationCount: number;
  /** full append-only history, most-recent observation first */
  observations: CompetitorObservationView[];
  createdAtIso: string;
  updatedAtIso: string;
}

const obsView = (o: CompetitorPriceObservation): CompetitorObservationView => ({
  id: o.id,
  amountMinor: o.amountMinor,
  currency: o.currency,
  observedOn: isoFromDb(o.observedOn),
  note: o.note,
  loggedAtIso: o.createdAt.toISOString(),
});

export function toCompetitorView(
  c: Competitor & { priceObservations: CompetitorPriceObservation[] },
): CompetitorView {
  // newest observation by the admin's observedOn date, then by write time
  const sorted = [...c.priceObservations].sort((a, b) => {
    const d = isoFromDb(b.observedOn).localeCompare(isoFromDb(a.observedOn));
    return d !== 0 ? d : b.createdAt.getTime() - a.createdAt.getTime();
  });
  return {
    id: c.id,
    name: c.name,
    sourceUrl: c.sourceUrl,
    sourceNote: c.sourceNote,
    locationNote: c.locationNote,
    distanceKm: c.distanceKm,
    propertyType: c.propertyType,
    bedrooms: c.bedrooms,
    capacity: c.capacity,
    amenities: c.amenities,
    rating: c.rating,
    reviewCount: c.reviewCount,
    priceSegment: c.priceSegment,
    tier: c.tier,
    enabled: c.enabled,
    pinned: c.pinned,
    manualPriority: c.manualPriority,
    comparability: scoreComparability({
      distanceKm: c.distanceKm,
      propertyType: c.propertyType,
      bedrooms: c.bedrooms,
      capacity: c.capacity,
      amenities: c.amenities,
      rating: c.rating,
      reviewCount: c.reviewCount,
      priceSegment: c.priceSegment,
      manualPriority: c.manualPriority,
      enabled: c.enabled,
      pinned: c.pinned,
    }),
    latestObservation: sorted[0] ? obsView(sorted[0]) : null,
    observationCount: sorted.length,
    observations: sorted.map(obsView),
    createdAtIso: c.createdAt.toISOString(),
    updatedAtIso: c.updatedAt.toISOString(),
  };
}

/** Every competitor with its comparability breakdown and full observation history. */
export async function listCompetitors(prisma: PrismaClient): Promise<CompetitorView[]> {
  const rows = await prisma.competitor.findMany({
    orderBy: [{ enabled: "desc" }, { name: "asc" }],
    include: { priceObservations: true },
  });
  return rows.map(toCompetitorView);
}
