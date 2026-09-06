import { prisma } from "@/lib/prisma";
import { buildCommandCenter } from "@/domain/commandCenter";
import { OverviewView } from "@/components/OverviewView";

export const dynamic = "force-dynamic";

export default async function OverviewPage() {
  return <OverviewView data={await buildCommandCenter(prisma)} />;
}
