import { describe, expect, it } from "vitest";
import { stripCodeFence } from "@/domain/brief/generate";

const OBJ = `{"headline":"h","topActions":[],"opportunitySummary":"s","freshnessNote":"f"}`;

describe("stripCodeFence", () => {
  it("returns plain JSON untouched", () => {
    expect(stripCodeFence(OBJ)).toBe(OBJ);
  });

  it("strips a ```json … ``` fence (the observed Haiku 4.5 format)", () => {
    expect(stripCodeFence("```json\n" + OBJ + "\n```")).toBe(OBJ);
  });

  it("strips a language-less ``` … ``` fence", () => {
    expect(stripCodeFence("```\n" + OBJ + "\n```")).toBe(OBJ);
  });

  it("tolerates whitespace / newlines around and inside the fence", () => {
    expect(stripCodeFence("  \n```json  \n\n  " + OBJ + "  \n\n```  \n")).toBe(OBJ);
    expect(stripCodeFence("\n\n   " + OBJ + "   \n\n")).toBe(OBJ);
  });

  it("handles a single-line fence with no newlines", () => {
    expect(stripCodeFence("```json " + OBJ + "```")).toBe(OBJ);
  });

  it("strips a leading-only or trailing-only fence marker (truncated output)", () => {
    expect(stripCodeFence("```json\n" + OBJ)).toBe(OBJ);
    expect(stripCodeFence(OBJ + "\n```")).toBe(OBJ);
  });

  it("only removes the fence — malformed inner content is left for JSON.parse to reject", () => {
    const broken = `{"headline": }`;
    expect(stripCodeFence("```json\n" + broken + "\n```")).toBe(broken);
    expect(() => JSON.parse(stripCodeFence("```json\n" + broken + "\n```"))).toThrow();
    // genuinely non-JSON prose is passed through unchanged (still fails downstream)
    expect(stripCodeFence("here is your brief: not json")).toBe("here is your brief: not json");
  });

  it("keeps an inner ``` sequence that is part of the content", () => {
    const withTicks = `{"headline":"use \\\`\\\`\\\` sparingly","topActions":[],"opportunitySummary":"s","freshnessNote":"f"}`;
    expect(stripCodeFence(withTicks)).toBe(withTicks);
  });
});
