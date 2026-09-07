// Loads and validates process.env once, at import time.
// `dotenv/config` reads a local .env if present; it never overrides vars that are
// already set (so container-injected env and CI env win). Next.js also loads .env
// for the web app — this makes the worker, seed and scripts behave the same way.
import "dotenv/config";
import { z } from "zod";

const schema = z.object({
  DATABASE_URL: z.string().url(),
  APP_URL: z.string().url().default("http://localhost:3000"),
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),

  AUTH_SECRET: z.string().min(32, "AUTH_SECRET must be at least 32 characters"),

  ENCRYPTION_KEY: z
    .string()
    .refine(
      (v) => {
        try {
          return Buffer.from(v, "base64").length === 32;
        } catch {
          return false;
        }
      },
      "ENCRYPTION_KEY must be a base64-encoded 32-byte key",
    ),

  CRON_SECRET: z.string().min(16, "CRON_SECRET must be at least 16 characters"),
  WORKER_TICK_SECONDS: z.coerce.number().int().positive().default(30),

  // AI Daily Brief (Phase 2). Server-only — never sent to the client.
  // OPTIONAL: with no key (or an empty one) the brief degrades gracefully to a
  // deterministic fallback summary (DailyBrief.status = SKIPPED); nothing crashes.
  ANTHROPIC_API_KEY: z
    .string()
    .optional()
    .transform((v) => (v && v.trim().length > 0 ? v.trim() : undefined)),
  ANTHROPIC_MODEL: z
    .string()
    .optional()
    .transform((v) => (v && v.trim().length > 0 ? v.trim() : "claude-sonnet-5")),

  // Only consumed by `npm run db:seed`.
  ADMIN_EMAIL: z.string().email().optional(),
  ADMIN_PASSWORD_HASH: z.string().optional(),
});

const parsed = schema.safeParse(process.env);

if (!parsed.success) {
  const issues = parsed.error.issues.map((i) => `  - ${i.path.join(".")}: ${i.message}`).join("\n");
  throw new Error(`Invalid environment configuration:\n${issues}\n\nCopy .env.example to .env and fill it in.`);
}

export const env = parsed.data;
export type Env = z.infer<typeof schema>;
