import { prisma } from "@/lib/prisma";
import { buildCommandCenter } from "@/domain/commandCenter";
import { buildAnalyticsOverview } from "@/domain/analytics";
import { OverviewView } from "@/components/OverviewView";
import { OverviewAnalyticsSection } from "@/components/OverviewAnalyticsSection";

export const dynamic = "force-dynamic";

export default async function OverviewPage() {
  const [commandCenter, analytics] = await Promise.all([
    buildCommandCenter(prisma),
    buildAnalyticsOverview(prisma),
  ]);
  return (
    <>
      <OverviewView data={commandCenter} />
      <OverviewAnalyticsSection data={analytics} />
    </>
  );
}
