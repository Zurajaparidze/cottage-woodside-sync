import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import type Anthropic from "@anthropic-ai/sdk";
import type { PrismaClient } from "@prisma/client";
import { generateDailyBrief } from "@/domain/brief/generate";
import { buildBriefContext } from "@/domain/brief/context";
import { hasTestDb, plusDays, resetDb, seedTopology, testPrisma } from "./helpers";

/** A fake Anthropic client whose single response is the given text. */
function mockAnthropic(text: string): Anthropic {
  return {
    messages: {
      create: async () => ({ content: [{ type: "text", text }] }),
    },
  } as unknown as Anthropic;
}
function throwingAnthropic(): Anthropic {
  return {
    messages: { create: async () => { throw new Error("529 overloaded https://api.anthropic.com/v1/messages"); } },
  } as unknown as Anthropic;
}
/**
 * A fake Anthropic client that returns each text in `texts` on successive
 * calls (the last one repeats if called again), and counts how many calls
 * were made — used to prove the retry fires exactly once.
 */
function mockAnthropicSeq(texts: string[]): Anthropic & { calls: number } {
  const client = {
    calls: 0,
    messages: {
      create: async () => {
        const i = Math.min(client.calls, texts.length - 1);
        client.calls += 1;
        return { content: [{ type: "text", text: texts[i] }] };
      },
    },
  };
  return client as unknown as Anthropic & { calls: number };
}

const D = (iso: string) => new Date(`${iso}T00:00:00Z`);

describe.skipIf(!hasTestDb)("AI Daily Brief generation (integration, mocked AI)", () => {
  let prisma: PrismaClient;
  let room2: string;
  const now = () => new Date(`${plusDays(0)}T03:30:00Z`);

  beforeEach(async () => {
    prisma = testPrisma();
    await resetDb(prisma);
    const { roomIds } = await seedTopology(prisma); // outboundSyncEnabled: true in seedTopology…
    await prisma.propertyConfig.updateMany({ data: { outboundSyncEnabled: false } }); // …flip to the real prod state (paused)
    room2 = roomIds["room-2"]!;
  });
  // Each test gets a fresh client in beforeEach; disconnect it here so the file
  // does not hold one Postgres connection open per test (the pool is shared and
  // small — leaking them exhausts `max_connections` as the file grows).
  afterEach(async () => {
    await prisma?.$disconnect();
  });
  afterAll(async () => {
    await prisma?.$disconnect();
  });

  async function seedRec() {
    return prisma.recommendation.create({
      data: {
        fingerprint: `fp-${Math.random()}`,
        detector: "orphan_night",
        kind: "DECREASE_PRICE",
        status: "PENDING",
        platform: "AIRBNB",
        currency: "USD",
        roomId: room2,
        roomName: "Room 2",
        stayDateStart: D(plusDays(14)),
        stayDateEnd: D(plusDays(15)),
        currentAmountMinor: 9000,
        recommendedMinMinor: 7200,
        recommendedMaxMinor: 8100,
        confidence: "HIGH",
        confidenceScore: 0.79,
        signals: { detector: "orphan_night", platform: "AIRBNB", currency: "USD" },
        reasons: ["a 1-night gap"],
        impactMaxMinor: 7200,
        impactDisclaimer: "rough",
        expiresAt: new Date(Date.now() + 48 * 3_600_000),
      },
    });
  }

  it("no ANTHROPIC key -> SKIPPED with a deterministic fallback; paused notice present and mentions manual entry", async () => {
    await seedRec();
    const b = await generateDailyBrief(prisma, { anthropic: null, now: now() });
    expect(b.status).toBe("SKIPPED");
    expect(b.model).toBeNull();
    expect(b.headline.length).toBeGreaterThan(0);
    expect(b.outboundPausedNotice).toMatch(/PAUSED/);
    expect(b.outboundPausedNotice).toMatch(/manually|by hand|nothing is pushed automatically/i);
    // fallback first action surfaces the paused fact ahead of any revenue point
    expect(b.topActions[0]!.text).toMatch(/paused|manual/i);
    expect(await prisma.dailyBrief.count()).toBe(1);
  });

  it("valid, evidence-traceable AI output -> status OK, fields persisted", async () => {
    const rec = await seedRec();
    const ctx = await buildBriefContext(prisma, { now: now() });
    const good = JSON.stringify({
      headline: "Outbound sync is paused — enter approved changes by hand in the Airbnb/Booking.com extranets.",
      topActions: [{ text: `Reduce Room 2 for ${ctx.topRecommendations[0]!.dateLabel} to $72–$81 on Airbnb (now $90 on Airbnb).`, recommendationId: rec.id }],
      opportunitySummary: `One orphan night on Room 2. Next-30-day occupancy is ${ctx.occupancy.d30.pct}%. Market comparison is not available yet.`,
      freshnessNote: `Snapshot history ${ctx.dataQuality.historyDays} days.`,
    });

    const b = await generateDailyBrief(prisma, { anthropic: mockAnthropic(good), now: now() });
    expect(b.status).toBe("OK");
    expect(b.aiAttempt).toBe("first");
    expect(b.validationError).toBeNull();
    expect(b.topActions[0]!.recommendationId).toBe(rec.id);
    const row = await prisma.dailyBrief.findFirstOrThrow();
    expect(row.status).toBe("OK");
    expect(row.headline).toContain("paused");
  });

  // ── regression: Claude Haiku 4.5 wraps its JSON in a markdown code fence ──
  async function validPayload(): Promise<{ json: string; recId: string }> {
    const rec = await seedRec();
    const ctx = await buildBriefContext(prisma, { now: now() });
    const json = JSON.stringify({
      headline: "Outbound sync is paused — enter approved changes by hand in the Airbnb/Booking.com extranets.",
      topActions: [{ text: `Reduce Room 2 for ${ctx.topRecommendations[0]!.dateLabel}.`, recommendationId: rec.id }],
      opportunitySummary: "One orphan night on Room 2. Market comparison is not available yet.",
      freshnessNote: `Snapshot history ${ctx.dataQuality.historyDays} days.`,
    });
    return { json, recId: rec.id };
  }

  it("a ```json …``` fenced response -> parsed, status OK (was falling back before the fix)", async () => {
    const { json, recId } = await validPayload();
    const b = await generateDailyBrief(prisma, { anthropic: mockAnthropic("```json\n" + json + "\n```"), now: now() });
    expect(b.status).toBe("OK");
    expect(b.validationError).toBeNull();
    expect(b.topActions[0]!.recommendationId).toBe(recId);
    expect((await prisma.dailyBrief.findFirstOrThrow()).status).toBe("OK");
  });

  it("a language-less ``` …``` fenced response -> parsed, status OK", async () => {
    const { json } = await validPayload();
    const b = await generateDailyBrief(prisma, { anthropic: mockAnthropic("```\n" + json + "\n```"), now: now() });
    expect(b.status).toBe("OK");
  });

  it("extra whitespace / newlines around the JSON -> parsed, status OK", async () => {
    const { json } = await validPayload();
    const b = await generateDailyBrief(prisma, { anthropic: mockAnthropic("\n\n   " + json + "  \n\n"), now: now() });
    expect(b.status).toBe("OK");
  });

  it("a prefill-style response with no leading brace -> the '{' is rejoined, status OK", async () => {
    const { json } = await validPayload();
    const b = await generateDailyBrief(prisma, { anthropic: mockAnthropic(json.slice(1)), now: now() }); // drop the opening "{"
    expect(b.status).toBe("OK");
  });

  it("a fence wrapping genuinely broken JSON still falls back", async () => {
    await seedRec();
    const b = await generateDailyBrief(prisma, { anthropic: mockAnthropic('```json\n{"headline": }\n```'), now: now() });
    expect(b.status).toBe("FALLBACK");
    expect(b.validationError).toBeTruthy();
  });

  // ── regression: Haiku non-deterministically exceeds headline .max(160) ──
  it("first response fails schema (headline too long), retry is valid -> status OK, retry content persisted", async () => {
    const rec = await seedRec();
    const ctx = await buildBriefContext(prisma, { now: now() });
    const tooLong = JSON.stringify({
      headline: "Outbound sync is paused so every approved price change has to be entered by hand in the Airbnb and Booking.com extranets because nothing at all is pushed automatically from here.", // > 160 chars
      topActions: [{ text: `Reduce Room 2 for ${ctx.topRecommendations[0]!.dateLabel}.`, recommendationId: rec.id }],
      opportunitySummary: "One orphan night on Room 2. Market comparison is not available yet.",
      freshnessNote: `Snapshot history ${ctx.dataQuality.historyDays} days.`,
    });
    const good = JSON.stringify({
      headline: "Outbound sync is paused — enter approved changes by hand in the Airbnb/Booking.com extranets.",
      topActions: [{ text: `Reduce Room 2 for ${ctx.topRecommendations[0]!.dateLabel} to $72–$81 on Airbnb (now $90 on Airbnb).`, recommendationId: rec.id }],
      opportunitySummary: "One orphan night on Room 2. Market comparison is not available yet.",
      freshnessNote: `Snapshot history ${ctx.dataQuality.historyDays} days.`,
    });
    expect(JSON.parse(tooLong).headline.length).toBeGreaterThan(160);

    const client = mockAnthropicSeq([tooLong, good]);
    const b = await generateDailyBrief(prisma, { anthropic: client, now: now() });
    expect(client.calls).toBe(2); // exactly one retry
    expect(b.status).toBe("OK");
    expect(b.aiAttempt).toBe("retry");
    expect(b.validationError).toBeNull();
    expect(b.headline).toBe(JSON.parse(good).headline);
    const row = await prisma.dailyBrief.findFirstOrThrow();
    expect(row.status).toBe("OK");
    expect(row.headline).toBe(JSON.parse(good).headline);
  });

  it("both attempts fail schema -> status FALLBACK, exactly one retry (no infinite loop)", async () => {
    await seedRec();
    const bad = JSON.stringify({
      headline: "x".repeat(200),
      topActions: [],
      opportunitySummary: "s",
      freshnessNote: "f",
    });
    const client = mockAnthropicSeq([bad, bad, bad]);
    const b = await generateDailyBrief(prisma, { anthropic: client, now: now() });
    expect(client.calls).toBe(2); // first + one retry, then give up
    expect(b.status).toBe("FALLBACK");
    expect(b.aiAttempt).toBeNull();
    expect(b.validationError).toBeTruthy();
    expect(b.headline.length).toBeGreaterThan(0);
  });

  it("a HALLUCINATED retry is still rejected by evidence checks (retry does not bypass validateBriefOutput)", async () => {
    await seedRec();
    const badShape = JSON.stringify({ headline: "y".repeat(200), topActions: [], opportunitySummary: "s", freshnessNote: "f" });
    const hallucinatedButWellShaped = JSON.stringify({
      headline: "Outbound sync is paused — changes are manual.",
      topActions: [{ text: "Raise the Airbnb rate to $250 for the holiday peak.", recommendationId: null }],
      opportunitySummary: "Market demand is up 60% versus comparable cabins nearby.",
      freshnessNote: "Fresh.",
    });
    const client = mockAnthropicSeq([badShape, hallucinatedButWellShaped]);
    const b = await generateDailyBrief(prisma, { anthropic: client, now: now() });
    expect(client.calls).toBe(2);
    expect(b.status).toBe("FALLBACK");
    expect(b.aiAttempt).toBeNull();
    expect(b.validationError).toMatch(/unverified (?:Airbnb )?amount: \$250|unverified percentage: 60%/);
    expect(b.opportunitySummary).not.toMatch(/\$250|60%/);
  });

  it("HALLUCINATED value in the AI output -> rejected, status FALLBACK, validationError set, fallback text shown", async () => {
    await seedRec();
    const hallucinated = JSON.stringify({
      headline: "Outbound sync is paused — changes are manual.",
      topActions: [{ text: "Raise the Airbnb rate to $250 for the holiday peak.", recommendationId: null }],
      opportunitySummary: "Market demand is up 60% versus comparable cabins nearby.",
      freshnessNote: "Fresh.",
    });

    // wrapped in a fence too — proves the fence strip did NOT weaken validation:
    // the fabrication is still caught after the fence is removed.
    const b = await generateDailyBrief(prisma, { anthropic: mockAnthropic("```json\n" + hallucinated + "\n```"), now: now() });
    expect(b.status).toBe("FALLBACK");
    expect(b.validationError).toMatch(/unverified (?:Airbnb )?amount: \$250|unverified percentage: 60%/);
    // the shown content is the deterministic fallback, not the hallucinated text
    expect(b.opportunitySummary).not.toMatch(/\$250|60%/);
    expect(b.headline.length).toBeGreaterThan(0);
    expect(b.outboundPausedNotice).toMatch(/PAUSED/);
  });

  it("malformed (non-JSON) AI output -> status FALLBACK, never throws", async () => {
    await seedRec();
    const b = await generateDailyBrief(prisma, { anthropic: mockAnthropic("here is your brief: not json at all"), now: now() });
    expect(b.status).toBe("FALLBACK");
    expect(b.validationError).toBeTruthy();
  });

  it("AI transport error -> status FALLBACK with a URL-redacted error, never throws", async () => {
    await seedRec();
    const b = await generateDailyBrief(prisma, { anthropic: throwingAnthropic(), now: now() });
    expect(b.status).toBe("FALLBACK");
    expect(b.validationError).not.toMatch(/https?:\/\//);
    expect(b.validationError).toContain("[redacted-url]");
  });

  it("is idempotent per Asia/Tbilisi civil date (one brief row per day)", async () => {
    await seedRec();
    await generateDailyBrief(prisma, { anthropic: null, now: now() });
    // a later call on the SAME Asia/Tbilisi day upserts, not appends
    await generateDailyBrief(prisma, { anthropic: null, now: new Date(`${plusDays(0)}T14:00:00Z`) });
    expect(await prisma.dailyBrief.count()).toBe(1);
  });
});
