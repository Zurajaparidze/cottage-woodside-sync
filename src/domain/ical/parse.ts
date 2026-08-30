import nodeIcal from "node-ical";
import { DateTime } from "luxon";
import type { Platform } from "@prisma/client";
import { deriveStatus, looksLikeReservation } from "./status";
import { IcalParseError, type SourceEvent } from "./types";

interface RawComponent {
  type?: string;
  uid?: unknown;
  start?: unknown;
  end?: unknown;
  datetype?: unknown;
  summary?: unknown;
  description?: unknown;
  status?: unknown;
  created?: unknown;
  lastmodified?: unknown;
}

export interface ParseOptions {
  /** IANA zone for interpreting date-time (not date-only) values. */
  timezone: string;
  platform: Platform;
}

/** node-ical builds VALUE=DATE as local midnight; read it back with local getters. */
function dateOnlyToIso(d: Date): string {
  const y = d.getFullYear();
  const m = `${d.getMonth() + 1}`.padStart(2, "0");
  const day = `${d.getDate()}`.padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function instantToIsoDate(d: Date, timezone: string): string {
  const dt = DateTime.fromJSDate(d).setZone(timezone);
  const iso = dt.isValid ? dt.toISODate() : null;
  if (!iso) throw new IcalParseError(`invalid date in feed: ${String(d)}`);
  return iso;
}

function addDaysIso(iso: string, days: number): string {
  const out = DateTime.fromISO(iso, { zone: "utc" }).plus({ days }).toISODate();
  if (!out) throw new IcalParseError(`could not add days to ${iso}`);
  return out;
}

/**
 * Parse an iCalendar document into normalised SourceEvents.
 * Throws IcalParseError for a body that is not iCalendar or that node-ical cannot read.
 * A well-formed calendar with zero events returns [].
 */
export function parseIcal(body: string, opts: ParseOptions): SourceEvent[] {
  if (typeof body !== "string" || !body.includes("BEGIN:VCALENDAR")) {
    throw new IcalParseError("response is not an iCalendar document");
  }

  let parsed: Record<string, RawComponent>;
  try {
    parsed = nodeIcal.sync.parseICS(body) as Record<string, RawComponent>;
  } catch (err) {
    throw new IcalParseError(
      `iCalendar parse failed: ${err instanceof Error ? err.message : String(err)}`,
    );
  }

  const hasCalendar = Object.values(parsed).some(
    (c) => c && (c.type === "VCALENDAR" || c.type === "VEVENT"),
  );
  if (!hasCalendar) throw new IcalParseError("no VCALENDAR content found");

  const events: SourceEvent[] = [];

  for (const comp of Object.values(parsed)) {
    if (!comp || comp.type !== "VEVENT") continue;

    const uid = typeof comp.uid === "string" ? comp.uid.trim() : "";
    if (!uid) continue;

    const start = comp.start instanceof Date ? comp.start : null;
    if (!start) continue;
    const rawEnd = comp.end instanceof Date ? comp.end : null;
    const dateOnly = comp.datetype === "date";

    let startDate: string;
    let endDate: string;
    if (dateOnly) {
      startDate = dateOnlyToIso(start);
      endDate = rawEnd ? dateOnlyToIso(rawEnd) : addDaysIso(startDate, 1);
    } else {
      startDate = instantToIsoDate(start, opts.timezone);
      endDate = rawEnd ? instantToIsoDate(rawEnd, opts.timezone) : addDaysIso(startDate, 1);
    }
    if (endDate <= startDate) endDate = addDaysIso(startDate, 1);

    const summary = typeof comp.summary === "string" ? comp.summary : null;
    const description = typeof comp.description === "string" ? comp.description : null;
    const statusProp = typeof comp.status === "string" ? comp.status : null;

    events.push({
      uid,
      startDate,
      endDate,
      status: deriveStatus(summary, statusProp, opts.platform),
      summary,
      description,
      icalCreatedAt: comp.created instanceof Date ? comp.created : null,
      icalLastModifiedAt: comp.lastmodified instanceof Date ? comp.lastmodified : null,
      looksLikeReservation: looksLikeReservation(summary, description),
    });
  }

  return events;
}
