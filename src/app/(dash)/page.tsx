import { prisma } from "@/lib/prisma";
import { buildCommandCenter } from "@/domain/commandCenter";
import { buildAnalyticsOverview } from "@/domain/analytics";
import { buildRevenueOverview } from "@/domain/revenue";
import { getLatestBrief } from "@/domain/brief";
import { OverviewView } from "@/components/OverviewView";
import { OverviewAnalyticsSection } from "@/components/OverviewAnalyticsSection";
import { DailyBriefHero } from "@/components/DailyBriefHero";
import { RecommendedActionsSection } from "@/components/RecommendedActionsSection";
import { PricingHeatmap } from "@/components/PricingHeatmap";

export const dynamic = "force-dynamic";

export default async function OverviewPage() {
  const [commandCenter, analytics, revenue, brief] = await Promise.all([
    buildCommandCenter(prisma),
    buildAnalyticsOverview(prisma),
    buildRevenueOverview(prisma),
    getLatestBrief(prisma),
  ]);
  return (
    <>
      <div className="mb-8">
        <DailyBriefHero data={brief} />
      </div>
      <OverviewView data={commandCenter} />
      <OverviewAnalyticsSection data={analytics} />
      <RecommendedActionsSection data={revenue} />
      <PricingHeatmap data={revenue} />
    </>
  );
}
