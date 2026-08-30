export type SourceEventStatus = "CONFIRMED" | "BLOCKED" | "CANCELLED" | "UNKNOWN";

/** A calendar event from a source feed, normalised to property-local civil dates. */
export interface SourceEvent {
  /** iCal UID — the only stable identity. Never fall back to SUMMARY text. */
  uid: string;
  /** YYYY-MM-DD, inclusive. */
  startDate: string;
  /** YYYY-MM-DD, exclusive (checkout day is free). */
  endDate: string;
  status: SourceEventStatus;
  summary: string | null;
  description: string | null;
  icalCreatedAt: Date | null;
  icalLastModifiedAt: Date | null;
  /** True when the event carries guest-reservation markers (used for echo vs. real-booking discrimination). */
  looksLikeReservation: boolean;
}

export class IcalParseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "IcalParseError";
  }
}
