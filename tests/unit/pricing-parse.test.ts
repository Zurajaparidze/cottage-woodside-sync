import { describe, expect, it } from "vitest";
import { MAX_PRICE_MINOR, minorToMajorString, parsePriceToMinor } from "@/components/priceInput";

describe("parsePriceToMinor (Settings › Pricing input)", () => {
  it("parses a plain whole number", () => {
    expect(parsePriceToMinor("120")).toBe(12000);
  });

  it("parses a two-decimal amount", () => {
    expect(parsePriceToMinor("150.50")).toBe(15050);
    expect(parsePriceToMinor("0.99")).toBe(99);
  });

  it("tolerates the way people type prices — currency symbol, thousands separators, whitespace", () => {
    expect(parsePriceToMinor("$150")).toBe(15000);
    expect(parsePriceToMinor("₾330")).toBe(33000);
    expect(parsePriceToMinor("1,250")).toBe(125000);
    expect(parsePriceToMinor("  150  ")).toBe(15000);
    expect(parsePriceToMinor("$1,299.99")).toBe(129999);
  });

  it("rejects an empty / blank string as invalid (never a silent $0)", () => {
    expect(parsePriceToMinor("")).toBeNull();
    expect(parsePriceToMinor("   ")).toBeNull();
  });

  it("rejects zero and negative amounts", () => {
    expect(parsePriceToMinor("0")).toBeNull();
    expect(parsePriceToMinor("0.00")).toBeNull();
    expect(parsePriceToMinor("-5")).toBeNull();
  });

  it("rejects non-numeric junk", () => {
    expect(parsePriceToMinor("abc")).toBeNull();
    expect(parsePriceToMinor("12x")).toBeNull();
    expect(parsePriceToMinor("1.2.3")).toBeNull();
    expect(parsePriceToMinor("1e5")).toBeNull();
  });

  it("rejects more than two decimal places (sub-minor-unit precision)", () => {
    expect(parsePriceToMinor("10.005")).toBeNull();
  });

  it("round-trips through minorToMajorString", () => {
    expect(minorToMajorString(12000)).toBe("120");
    expect(minorToMajorString(15050)).toBe("150.5");
    expect(parsePriceToMinor(minorToMajorString(9999))).toBe(9999);
  });

  it("MAX_PRICE_MINOR matches the /api/prices cap", () => {
    expect(MAX_PRICE_MINOR).toBe(100_000_00);
  });
});
