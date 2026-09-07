import { describe, expect, it } from "vitest";
import { formatMoney, roundToUnit, signed } from "@/domain/revenue/money";

describe("money helpers", () => {
  it("formatMoney: known symbol, whole vs fractional units", () => {
    expect(formatMoney(9000, "USD")).toBe("$90");
    expect(formatMoney(8360, "USD")).toBe("$83.60");
    expect(formatMoney(12000, "GEL")).toBe("₾120");
  });

  it("formatMoney: unknown currency code falls back to a suffix form", () => {
    expect(formatMoney(9500, "XYZ")).toBe("95 XYZ");
  });

  it("roundToUnit snaps to whole currency units", () => {
    expect(roundToUnit(8360)).toBe(8400);
    expect(roundToUnit(8340)).toBe(8300);
    expect(roundToUnit(9000)).toBe(9000);
  });

  it("signed prefixes a plus for positive numbers only", () => {
    expect(signed(4)).toBe("+4");
    expect(signed(0)).toBe("0");
    expect(signed(-3)).toBe("-3");
  });
});
