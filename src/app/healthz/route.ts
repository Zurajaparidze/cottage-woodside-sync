import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";

/** Plain-text liveness/readiness probe for load balancers and uptime monitors. */
export async function GET() {
  try {
    await prisma.$queryRaw`SELECT 1`;
    return new Response("ok\n", { status: 200, headers: { "Content-Type": "text/plain; charset=utf-8" } });
  } catch {
    return new Response("degraded\n", { status: 503, headers: { "Content-Type": "text/plain; charset=utf-8" } });
  }
}
