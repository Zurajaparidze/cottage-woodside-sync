import type { PrismaClient } from "@prisma/client";
import { computeOccupancy } from "./occupancy";
import { computeBookingPace } from "./pace";
import { computeLeadTime } from "./leadTime";
import { computeDataQuality } from "./quality";
import type { AnalyticsOverview } from "./types";

export { captureSnapshot } from "./snapshot";
export { computeOccupancy } from "./occupancy";
export { computeBookingPace } from "./pace";
export { computeLeadTime } from "./leadTime";
export { computeDataQuality } from "./quality";
export * from "./config";
export type * from "./types";

/**
 * Everything the Overview analytics section needs, in one read-only pass.
 * Reads the snapshot tables plus current canonical state; touches no existing
 * domain module and writes nothing.
 */
export async function buildAnalyticsOverview(
  prisma: PrismaClient,
  opts: { now?: Date } = {},
): Promise<AnalyticsOverview> {
  const [occupancy, pace, leadTime, quality] = await Promise.all([
    computeOccupancy(prisma, opts),
    computeBookingPace(prisma),
    computeLeadTime(prisma, opts),
    computeDataQuality(prisma, opts),
  ]);
  return { occupancy, pace, leadTime, quality };
}
