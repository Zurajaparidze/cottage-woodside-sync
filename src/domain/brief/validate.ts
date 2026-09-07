import { DateTime } from "luxon";
import type { BriefContext } from "./context";
import type { BriefOutput } from "./schema";

const MONTHS = "jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec";

/** Every currency amount, %, and day-of-month the CONTEXT legitimately supports. */
function evidenceUniverse(ctx: BriefContext): { money: Set<number>; pct: Set<number>; days: Set<number>; recIds: Set<string> } {
  const money = new Set<number>();
  const pct = new Set<number>();
  const days = new Set<number>();
  const recIds = new Set<string>();

  const addMoney = (label: string) => {
    for (const m of label.matchAll(/[$€£₾]\s?(\d[\d,]*(?:\.\d+)?)/g)) money.add(Number(m[1]!.replace(/,/g, "")));
  };

  pct.add(ctx.occupancy.d30.pct);
  pct.add(ctx.occupancy.d60.pct);
  pct.add(ctx.occupancy.d90.pct);

  days.add(DateTime.fromISO(ctx.date, { zone: "utc" }).day);

  for (const r of ctx.topRecommendations) {
    recIds.add(r.id);
    addMoney(r.currentPrice);
    addMoney(r.recommendedRange);
    // every night the recommendation actually covers
    let d = DateTime.fromISO(r.stayDateStart, { zone: "utc" });
    const end = DateTime.fromISO(r.stayDateEnd, { zone: "utc" });
    while (d < end) {
      days.add(d.day);
      d = d.plus({ days: 1 });
    }
  }
  return { money, pct, days, recIds };
}

/**
 * Reject an AI brief whose text asserts a price, percentage, date or
 * recommendation id that is not present in the evidence CONTEXT. The caller
 * shows a deterministic fallback instead of unverified content.
 */
export function validateBriefOutput(out: BriefOutput, ctx: BriefContext): { ok: boolean; violations: string[] } {
  const v: string[] = [];
  const u = evidenceUniverse(ctx);

  for (const a of out.topActions) {
    if (a.recommendationId !== null && !u.recIds.has(a.recommendationId)) {
      v.push(`topActions references unknown recommendationId "${a.recommendationId}"`);
    }
  }

  const blobs = [out.headline, out.opportunitySummary, out.freshnessNote, ...out.topActions.map((a) => a.text)];
  for (const text of blobs) {
    for (const m of text.matchAll(/[$€£₾]\s?(\d[\d,]*(?:\.\d+)?)/g)) {
      const n = Number(m[1]!.replace(/,/g, ""));
      if (!u.money.has(n)) v.push(`brief asserts an unverified amount: ${m[0]}`);
    }
    for (const m of text.matchAll(/(\d+(?:\.\d+)?)\s?%/g)) {
      const n = Number(m[1]);
      if (!u.pct.has(n)) v.push(`brief asserts an unverified percentage: ${m[0]}`);
    }
    for (const m of text.matchAll(new RegExp(`\\b(?:${MONTHS})[a-z]*\\.?\\s+(\\d{1,2})`, "gi"))) {
      const day = Number(m[1]);
      if (!u.days.has(day)) v.push(`brief asserts a date not covered by any recommendation: ${m[0]}`);
    }
  }

  return { ok: v.length === 0, violations: v };
}
