import Anthropic from "@anthropic-ai/sdk";
import { env } from "@/lib/env";

/**
 * Returns a configured Anthropic client, or `null` when `ANTHROPIC_API_KEY` is
 * not set. Callers MUST handle the null case — the AI Daily Brief degrades to a
 * deterministic fallback rather than failing.
 */
export function getAnthropic(): Anthropic | null {
  if (!env.ANTHROPIC_API_KEY) return null;
  return new Anthropic({ apiKey: env.ANTHROPIC_API_KEY });
}

export const anthropicModel = (): string => env.ANTHROPIC_MODEL;
