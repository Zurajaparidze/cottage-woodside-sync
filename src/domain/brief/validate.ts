import { DateTime } from "luxon";
import { currencySymbol } from "@/domain/revenue/money";
import type { BriefContext } from "./context";
import type { BriefOutput } from "./schema";

const MONTHS = "jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec";
const MONEY_RE = /([$€£₾])\s?(\d[\d,]*(?:\.\d+)?)/g;

type PlatformKey = "airbnb" | "booking";
const platformName: Record<PlatformKey, string> = { airbnb: "Airbnb", booking: "Booking.com" };

interface EvidenceUniverse {
  /** money amounts legitimately supported, split by the channel they belong to */
  moneyByPlatform: Record<PlatformKey, Set<number>>;
  /** the currency symbol each channel prices in (e.g. Airbnb "$", Booking.com "₾") */
  symbolByPlatform: Record<PlatformKey, string>;
  pct: Set<number>;
  days: Set<number>;
  recIds: Set<string>;
}

/** Every currency amount (per channel), %, and day-of-month the CONTEXT supports. */
function evidenceUniverse(ctx: BriefContext): EvidenceUniverse {
  const moneyByPlatform: Record<PlatformKey, Set<number>> = { airbnb: new Set(), booking: new Set() };
  const pct = new Set<number>();
  const days = new Set<number>();
  const recIds = new Set<string>();

  const symbolByPlatform: Record<PlatformKey, string> = {
    airbnb: currencySymbol(ctx.platformCurrencies.airbnb),
    booking: currencySymbol(ctx.platformCurrencies.booking),
  };

  const addMoney = (bucket: Set<number>, label: string) => {
    for (const m of label.matchAll(MONEY_RE)) bucket.add(Number(m[2]!.replace(/,/g, "")));
  };

  pct.add(ctx.occupancy.d30.pct);
  pct.add(ctx.occupancy.d60.pct);
  pct.add(ctx.occupancy.d90.pct);

  days.add(DateTime.fromISO(ctx.date, { zone: "utc" }).day);

  for (const r of ctx.topRecommendations) {
    recIds.add(r.id);
    const key: PlatformKey | null = r.platform === "AIRBNB" ? "airbnb" : r.platform === "BOOKING" ? "booking" : null;
    if (key) {
      addMoney(moneyByPlatform[key], r.currentPrice);
      addMoney(moneyByPlatform[key], r.recommendedRange);
    }
    // every night the recommendation actually covers
    let d = DateTime.fromISO(r.stayDateStart, { zone: "utc" });
    const end = DateTime.fromISO(r.stayDateEnd, { zone: "utc" });
    while (d < end) {
      days.add(d.day);
      d = d.plus({ days: 1 });
    }
  }
  return { moneyByPlatform, symbolByPlatform, pct, days, recIds };
}

/**
 * Reject an AI brief whose text asserts a price, percentage, date or
 * recommendation id that is not present in the evidence CONTEXT.
 *
 * Prices are checked PER CHANNEL: every money amount in the brief must name its
 * platform (Airbnb / Booking.com), be written with that platform's own currency
 * symbol, and be a value the evidence carries for that platform. A bare price,
 * or an Airbnb amount shown with the Booking.com currency symbol (or vice
 * versa), is rejected — the two channels' prices are never conflated.
 * The caller shows a deterministic fallback instead of unverified content.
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
    const mentionsAirbnb = /\bairbnb\b/i.test(text);
    const mentionsBooking = /\bbooking(?:\.com)?\b/i.test(text);

    for (const m of text.matchAll(MONEY_RE)) {
      const sym = m[1]!;
      const n = Number(m[2]!.replace(/,/g, ""));
      const mentioned: PlatformKey[] = [
        ...(mentionsAirbnb ? (["airbnb"] as const) : []),
        ...(mentionsBooking ? (["booking"] as const) : []),
      ];

      if (mentioned.length === 0) {
        v.push(`brief states a price with no channel named: ${m[0]}`);
        continue;
      }
      // the amount must belong to one named channel: right currency symbol AND a value the evidence has for it
      const okFor = mentioned.find((k) => sym === u.symbolByPlatform[k] && u.moneyByPlatform[k].has(n));
      if (okFor) continue;

      const symMatch = mentioned.find((k) => sym === u.symbolByPlatform[k]);
      if (!symMatch) {
        const expected = mentioned.map((k) => `${platformName[k]} uses "${u.symbolByPlatform[k]}"`).join(", ");
        v.push(`brief pairs "${m[0]}" with the wrong currency for the channel named (${expected})`);
      } else {
        v.push(`brief asserts an unverified ${platformName[symMatch]} amount: ${m[0]}`);
      }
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
