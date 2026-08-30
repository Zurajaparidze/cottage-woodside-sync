import { describe, expect, it } from "vitest";
import { deriveStatus, looksLikeReservation } from "@/domain/ical/status";

describe("deriveStatus", () => {
  it("STATUS:CANCELLED always wins", () => {
    expect(deriveStatus("Reserved", "CANCELLED", "AIRBNB")).toBe("CANCELLED");
  });

  it("Airbnb reservation summary", () => {
    expect(deriveStatus("Reserved", "CONFIRMED", "AIRBNB")).toBe("CONFIRMED");
  });

  it("Airbnb block summary", () => {
    expect(deriveStatus("Airbnb (Not available)", null, "AIRBNB")).toBe("BLOCKED");
    expect(deriveStatus("Blocked", null, "AIRBNB")).toBe("BLOCKED");
  });

  it("Booking.com closed / reserved", () => {
    expect(deriveStatus("CLOSED - Not available", null, "BOOKING")).toBe("BLOCKED");
    expect(deriveStatus("Reserved", null, "BOOKING")).toBe("CONFIRMED");
  });

  it("falls back to UNKNOWN", () => {
    expect(deriveStatus("Something odd", null, "AIRBNB")).toBe("UNKNOWN");
    expect(deriveStatus(null, null, "BOOKING")).toBe("UNKNOWN");
  });
});

describe("looksLikeReservation", () => {
  it("true for reservation markers", () => {
    expect(looksLikeReservation("Reserved", null)).toBe(true);
    expect(
      looksLikeReservation("CLOSED - Not available", "Reservation URL: https://www.airbnb.com/hosting/reservations/details/HM1"),
    ).toBe(true);
    expect(looksLikeReservation(null, "Phone Number (Last 4 Digits): 1234")).toBe(true);
  });

  it("false for a plain block", () => {
    expect(looksLikeReservation("Airbnb (Not available)", null)).toBe(false);
    expect(looksLikeReservation("CLOSED - Not available", "CLOSED - Not available")).toBe(false);
  });
});
