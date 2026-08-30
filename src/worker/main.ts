// Standalone sync worker. Wakes every WORKER_TICK_SECONDS, runs one sync pass
// over every feed whose nextFetchAt is due. A Postgres advisory lock (inside
// runSyncPass) keeps passes from overlapping across processes; an in-process
// guard covers the common single-container case.
import { env } from "@/lib/env";
import { prisma } from "@/lib/prisma";
import { log } from "@/lib/log";
import { runSyncPass } from "@/domain/ingest/runSyncPass";

let ticking = false;

async function tick(): Promise<void> {
  if (ticking) {
    log("warn", "tick skipped — previous tick still running");
    return;
  }
  ticking = true;
  try {
    const res = await runSyncPass(prisma, { trigger: "SCHEDULED" });
    if (!res.ran) log("info", "pass skipped", { reason: res.skippedReason });
    else if (res.feedsAttempted > 0)
      log("info", "pass done", {
        syncRunId: res.syncRunId,
        feeds: `${res.feedsSucceeded}/${res.feedsAttempted}`,
        changes: res.changesDetected,
      });
  } catch (err) {
    log("error", "tick failed", { err: err instanceof Error ? err.message : String(err) });
  } finally {
    ticking = false;
  }
}

async function main(): Promise<void> {
  log("info", "worker starting", {
    tickSeconds: env.WORKER_TICK_SECONDS,
    nodeEnv: env.NODE_ENV,
  });
  await prisma.$queryRaw`SELECT 1`;

  await tick();
  const timer = setInterval(() => void tick(), env.WORKER_TICK_SECONDS * 1000);

  let stopping = false;
  const shutdown = async (signal: string): Promise<void> => {
    if (stopping) return;
    stopping = true;
    log("info", "worker stopping", { signal });
    clearInterval(timer);
    // let an in-flight pass finish (bounded) so the sync lock is released cleanly
    for (let i = 0; i < 300 && ticking; i++) await new Promise((r) => setTimeout(r, 100));
    await prisma.$disconnect().catch(() => {});
    process.exit(0);
  };
  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
}

void main().catch((err) => {
  log("error", "worker crashed", { err: err instanceof Error ? err.message : String(err) });
  process.exit(1);
});
