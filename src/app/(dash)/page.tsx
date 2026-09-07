import { prisma } from "@/lib/prisma";
import { buildCommandCenter } from "@/domain/commandCenter";
import { buildAnalyticsOverview } from "@/domain/analytics";
import { buildRevenueOverview } from "@/domain/revenue";
import { OverviewView } from "@/components/OverviewView";
import { OverviewAnalyticsSection } from "@/components/OverviewAnalyticsSection";
import { RecommendedActionsSection } from "@/components/RecommendedActionsSection";
import { PricingHeatmap } from "@/components/PricingHeatmap";

export const dynamic = "force-dynamic";

export default async function OverviewPage() {
  const [commandCenter, analytics, revenue] = await Promise.all([
    buildCommandCenter(prisma),
    buildAnalyticsOverview(prisma),
    buildRevenueOverview(prisma),
  ]);
  return (
    <>
      <OverviewView data={commandCenter} />
      <OverviewAnalyticsSection data={analytics} />
      <RecommendedActionsSection data={revenue} />
      <PricingHeatmap data={revenue} />
    </>
  );
}
