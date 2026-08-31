import { prisma } from "@/lib/prisma";
import { buildOverview } from "@/domain/overview";
import { OverviewView } from "@/components/OverviewView";

export const dynamic = "force-dynamic";

export default async function OverviewPage() {
  const overview = await buildOverview(prisma);
  return <OverviewView data={overview} />;
}
