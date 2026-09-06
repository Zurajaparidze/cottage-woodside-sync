import type { Platform } from "@prisma/client";
import type { SourceEventStatus } from "./types";

const RESERVED_RE = /\breserved\b/i;
const BLOCKED_RE = /\b(not\s+available|unavailable|blocked|closed)\b/i;

/**
 * Map a feed event to our status. STATUS:CANCELLED always wins. SUMMARY text only
 * refines; it is never used as identity.
 *
 * Booking.com's iCal export is availability-only and opaque: it emits *only*
 * unavailable periods, and labels every one of them — real guest booking or
 * manual closure — identically as "CLOSED - Not available", with no STATUS and
 * an empty DESCRIPTION. There is no signal in the feed to tell a booking from a
 * hold, so any non-cancelled Booking.com event is treated as real occupancy
 * (its room-type listing maps to exactly one physical room). Echo suppression is
 * unaffected — it keys on `looksLikeReservation` (still false here) and the
 * emitted-range fingerprint, not on this status.
 */
export function deriveStatus(
  summary: string | null,
  statusProp: string | null,
  platform: Platform,
): SourceEventStatus {
  const prop = (statusProp ?? "").toUpperCase();
  if (prop === "CANCELLED") return "CANCELLED";

  const s = summary ?? "";
  if (RESERVED_RE.test(s)) return "CONFIRMED";
  if (platform === "BOOKING") return "CONFIRMED";
  if (BLOCKED_RE.test(s)) return "BLOCKED";
  if (prop === "CONFIRMED") return "CONFIRMED";
  return "UNKNOWN";
}

/**
 * True when the event looks like a real guest reservation rather than a plain
 * "not available" block — reservation URL, phone digits, or an explicit "Reserved".
 * Airbnb re-exports imported blocks generically, so a block shape + a fingerprint
 * match is our echo; a reservation shape is a genuine collision.
 */
export function looksLikeReservation(summary: string | null, description: string | null): boolean {
  const hay = `${summary ?? ""}\n${description ?? ""}`;
  return (
    RESERVED_RE.test(hay) ||
    /reservation\s+url/i.test(hay) ||
    /airbnb\.[a-z.]+\/hosting\/reservations/i.test(hay) ||
    /phone\s+number\s*\(last\s*4/i.test(hay)
  );
}
