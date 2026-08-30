import { describe, expect, it } from "vitest";
import { reservationFingerprint, sourceEventGroupId } from "@/domain/resolve/ids";

describe("id helpers", () => {
  it("sourceEventGroupId is deterministic and separates fields", () => {
    expect(sourceEventGroupId("L1", "abc")).toBe(sourceEventGroupId("L1", "abc"));
    expect(sourceEventGroupId("L1", "abc")).not.toBe(sourceEventGroupId("L1", "abcd"));
    // no delimiter collision: ("L1","a b") vs ("L1 a","b")
    expect(sourceEventGroupId("L1", "a b")).not.toBe(sourceEventGroupId("L1 a", "b"));
  });

  it("reservationFingerprint is stable per room+range", () => {
    const a = reservationFingerprint("room-3", "2026-05-01", "2026-05-04");
    expect(a).toBe(reservationFingerprint("room-3", "2026-05-01", "2026-05-04"));
    expect(a).not.toBe(reservationFingerprint("room-4", "2026-05-01", "2026-05-04"));
    expect(a).not.toBe(reservationFingerprint("room-3", "2026-05-02", "2026-05-04"));
    expect(a).toMatch(/^[0-9a-f]{64}$/);
  });
});
