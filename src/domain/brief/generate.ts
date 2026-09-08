import { createHash } from "node:crypto";
import type Anthropic from "@anthropic-ai/sdk";
import type { DailyBriefStatus, PrismaClient } from "@prisma/client";
import { ZodError } from "zod";

import { isoFromDb, toDbDate } from "@/lib/dates";
import { log, redactStr } from "@/lib/log";
import { getAnthropic, anthropicModel } from "@/lib/anthropic";
import { buildBriefContext, type BriefContext } from "./context";
import { briefOutputSchema, type BriefOutput } from "./schema";
import { validateBriefOutput } from "./validate";

const MAX_TOKENS = 700;

const SYSTEM = `You write a very short daily revenue brief for a 5-room vacation rental.
You are given a CONTEXT JSON object. It is the ONLY source of facts.

Rules — a violation causes your output to be discarded:
- Reply with ONE minified JSON object only. No markdown, no prose outside JSON.
- Shape: {"headline": string, "topActions": [{"text": string, "recommendationId": string|null}] (0-3 items), "opportunitySummary": string, "freshnessNote": string}
- NEVER state a price, percentage or calendar date that is not present verbatim in CONTEXT.
- Prices are PER CHANNEL. Airbnb and Booking.com hold separate prices in different currencies (CONTEXT.platformCurrencies). Quote a price only as a recommendation's currentPrice / recommendedRange already gives it — WITH its channel and its own currency symbol (e.g. "$87 on Airbnb", "₾230 on Booking.com"). Never write a bare amount, never put one channel's number next to the other channel's currency symbol, and never add / average / convert between the two.
- Refer to a recommendation by copying its "id" into recommendationId. Use null for general remarks.
- If CONTEXT.outboundSyncPaused is true, the FIRST sentence of headline OR the first topAction MUST say that approved price changes are entered manually in the Airbnb/Booking.com extranets (nothing is pushed automatically).
- freshnessNote: one line on data recency using only CONTEXT.dataQuality / CONTEXT.pace fields.
- If CONTEXT.deferred is non-empty, do not imply market/competitor insight exists.
- Length limits — stay well under each, do not exceed: headline <= 140 characters; each topAction text <= 200 characters; opportunitySummary <= 400 characters; freshnessNote <= 200 characters.`;

function fallbackBrief(ctx: BriefContext): BriefOutput {
  const top = ctx.topRecommendations[0];
  const actions: BriefOutput["topActions"] = [];
  if (ctx.outboundSyncPaused) {
    actions.push({ text: "Outbound sync is paused — apply any approved price change by hand in the Airbnb / Booking.com extranets.", recommendationId: null });
  }
  if (top) {
    const verb = top.kind === "INCREASE_PRICE" ? "Raise" : top.kind === "DECREASE_PRICE" ? "Reduce" : "Review";
    actions.push({
      text: `${verb} ${top.roomName ?? "pricing"} for ${top.dateLabel}: ${top.recommendedRange} (now ${top.currentPrice}, ${top.confidence.toLowerCase()} confidence).`,
      recommendationId: top.id,
    });
  }
  const headline = ctx.outboundSyncPaused
    ? `Outbound sync paused — ${ctx.openRecommendationCount} open recommendation(s); price changes are manual.`
    : `${ctx.openRecommendationCount} open recommendation(s); next-30-day occupancy ${ctx.occupancy.d30.pct}%.`;
  const opportunitySummary = top
    ? `Best opportunity: ${top.detector.replace(/_/g, " ")} on ${top.roomName ?? "the property"} (${top.dateLabel}). ${ctx.openRecommendationCount} recommendation(s) awaiting review. Market comparison is not available yet.`
    : `No open recommendations right now. Next-30-day occupancy is ${ctx.occupancy.d30.pct}%. Market comparison is not available yet.`;
  const freshnessNote = ctx.pace.insufficientHistory
    ? `Booking-pace baseline still forming — ${ctx.pace.historyDays} day(s) of snapshots. Occupancy read from ${ctx.occupancy.source}.`
    : `Snapshot history ${ctx.dataQuality.historyDays} day(s)${ctx.dataQuality.stale ? " (stale)" : ""}; occupancy from ${ctx.occupancy.source}.`;
  return {
    headline,
    topActions: actions.slice(0, 3),
    opportunitySummary,
    freshnessNote,
  };
}

function extractText(resp: Anthropic.Messages.Message): string {
  return resp.content
    .filter((b): b is Anthropic.Messages.TextBlock => b.type === "text")
    .map((b) => b.text)
    .join("")
    .trim();
}

/**
 * Remove a wrapping markdown code fence, if the model added one despite the
 * "no markdown" instruction (Claude Haiku 4.5 reliably does). Handles ```json,
 * a language-less ```, a leading-only or trailing-only fence, and arbitrary
 * surrounding whitespace / newlines. Only the fence characters are stripped —
 * the inner text is returned untouched, so malformed / non-JSON content still
 * fails `JSON.parse` and falls back exactly as before.
 */
export function stripCodeFence(text: string): string {
  let s = text.trim();
  const wrapped = s.match(/^```[a-zA-Z0-9_-]*[ \t]*\r?\n?([\s\S]*?)\r?\n?[ \t]*```$/);
  if (wrapped) return wrapped[1]!.trim();
  s = s.replace(/^```[a-zA-Z0-9_-]*[ \t]*\r?\n?/, "").replace(/\r?\n?[ \t]*```[ \t]*$/, "");
  return s.trim();
}

export interface GeneratedBrief {
  briefDate: string;
  status: DailyBriefStatus;
  model: string | null;
  headline: string;
  topActions: BriefOutput["topActions"];
  opportunitySummary: string;
  freshnessNote: string;
  outboundPausedNotice: string;
  validationError: string | null;
  /**
   * Which model call produced a schema-valid response: "first" on the initial
   * attempt, "retry" if the initial response failed `JSON.parse` /
   * `briefOutputSchema.parse` and the single retry succeeded. `null` when no
   * schema-valid response was obtained (SKIPPED, FALLBACK) — not persisted as a
   * column, recorded via `log()` for later observability.
   */
  aiAttempt: "first" | "retry" | null;
}

/**
 * Generate (and persist, idempotent per Asia/Tbilisi civil date) the AI Daily
 * Brief. Never throws: any AI / parse / schema / evidence-validation failure
 * falls back to a deterministic summary (status FALLBACK); a missing API key
 * falls back too (status SKIPPED). The outbound-paused operational fact is
 * always carried in `outboundPausedNotice`, ahead of any revenue point.
 */
export async function generateDailyBrief(
  prisma: PrismaClient,
  opts: { anthropic?: Anthropic | null; model?: string; now?: Date } = {},
): Promise<GeneratedBrief> {
  const now = opts.now ?? new Date();
  const ctx = await buildBriefContext(prisma, { now });
  const client = opts.anthropic !== undefined ? opts.anthropic : getAnthropic();
  const model = opts.model ?? anthropicModel();
  const pausedNotice = ctx.outboundSyncPaused
    ? "Outbound sync is PAUSED. Approved price changes must be entered by hand in the Airbnb / Booking.com extranets — nothing is pushed automatically."
    : "Outbound sync is on.";
  const contextHash = createHash("sha256").update(JSON.stringify(ctx)).digest("hex").slice(0, 32);

  let status: DailyBriefStatus;
  let out: BriefOutput;
  let validationError: string | null = null;
  let aiAttempt: "first" | "retry" | null = null;

  if (!client) {
    status = "SKIPPED";
    out = fallbackBrief(ctx);
  } else {
    const messages: Anthropic.Messages.MessageParam[] = [
      { role: "user", content: `CONTEXT:\n${JSON.stringify(ctx)}` },
      // Prefill the reply with "{" so the model is constrained to continue valid
      // JSON from the first character — it cannot open with prose or a code
      // fence. `stripCodeFence` below still handles a trailing fence.
      { role: "assistant", content: "{" },
    ];
    const callAndParse = async (): Promise<BriefOutput> => {
      const resp = await client.messages.create({ model, max_tokens: MAX_TOKENS, system: SYSTEM, messages });
      let raw = stripCodeFence(extractText(resp));
      if (!raw.startsWith("{")) raw = `{${raw}`; // rejoin the prefilled "{"
      return briefOutputSchema.parse(JSON.parse(raw));
    };

    try {
      let parsed: BriefOutput;
      try {
        parsed = await callAndParse();
        aiAttempt = "first";
      } catch (firstErr) {
        // Retry exactly once when the response was structurally unusable —
        // malformed JSON (SyntaxError) or a schema violation such as an
        // over-long headline (ZodError). Transport / API errors are not
        // retried here; they propagate straight to FALLBACK.
        if (!(firstErr instanceof SyntaxError || firstErr instanceof ZodError)) throw firstErr;
        log("warn", "brief.ai.retry", {
          reason: firstErr instanceof ZodError ? "schema" : "json",
          detail: redactStr(firstErr instanceof Error ? firstErr.message : String(firstErr)).slice(0, 300),
        });
        parsed = await callAndParse(); // a second failure falls through to the outer catch
        aiAttempt = "retry";
      }
      const check = validateBriefOutput(parsed, ctx);
      if (!check.ok) {
        status = "FALLBACK";
        validationError = check.violations.join("; ").slice(0, 500);
        out = fallbackBrief(ctx);
        aiAttempt = null;
      } else {
        status = "OK";
        out = parsed;
      }
    } catch (err) {
      status = "FALLBACK";
      validationError = redactStr(err instanceof Error ? err.message : String(err)).slice(0, 500);
      out = fallbackBrief(ctx);
      aiAttempt = null;
    }
  }

  if (aiAttempt) log("info", "brief.ai.attempt", { attempt: aiAttempt, briefDate: ctx.date });

  const briefDate = ctx.date;
  const data = {
    status,
    model: client ? model : null,
    headline: out.headline,
    topActions: out.topActions as unknown as object,
    opportunitySummary: out.opportunitySummary,
    freshnessNote: out.freshnessNote,
    outboundPausedNotice: pausedNotice,
    validationError,
    contextHash,
    generatedAt: now,
  };
  await prisma.dailyBrief.upsert({
    where: { briefDate: toDbDate(briefDate) },
    create: { briefDate: toDbDate(briefDate), ...data },
    update: data,
  });

  return {
    briefDate,
    status,
    model: data.model,
    headline: out.headline,
    topActions: out.topActions,
    opportunitySummary: out.opportunitySummary,
    freshnessNote: out.freshnessNote,
    outboundPausedNotice: pausedNotice,
    validationError,
    aiAttempt,
  };
}

export interface LatestBrief extends GeneratedBrief {
  generatedAtIso: string;
}

/** The most recent persisted brief, for the Overview hero. */
export async function getLatestBrief(prisma: PrismaClient): Promise<LatestBrief | null> {
  const row = await prisma.dailyBrief.findFirst({ orderBy: { generatedAt: "desc" } });
  if (!row) return null;
  return {
    briefDate: isoFromDb(row.briefDate),
    status: row.status,
    model: row.model,
    headline: row.headline ?? "",
    topActions: (row.topActions as BriefOutput["topActions"] | null) ?? [],
    opportunitySummary: row.opportunitySummary ?? "",
    freshnessNote: row.freshnessNote ?? "",
    outboundPausedNotice: row.outboundPausedNotice,
    validationError: row.validationError,
    aiAttempt: null, // not persisted as a column; see GeneratedBrief.aiAttempt
    generatedAtIso: row.generatedAt.toISOString(),
  };
}

export { fallbackBrief };
