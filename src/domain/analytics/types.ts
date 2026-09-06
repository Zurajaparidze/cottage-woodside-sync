/** Shared result shapes for the analytics layer. All counts are ROOM-NIGHTS. */

export type Health = "healthy" | "degraded" | "error";

/* ─────────────── snapshot capture ─────────────── */

export interface SnapshotCaptureResult {
  ok: boolean;
  captureDate: string; // YYYY-MM-DD (Asia/Tbilisi civil date)
  snapshotRunId: string | null;
  trigger: "CRON" | "MANUAL" | "BACKFILL";
  windowDays: number;
  roomNightsWritten: number;
  daysWritten: number;
  roomsWritten: number;
  coverage: {
    airbnb: boolean;
    booking: boolean;
    perPlatform: {
      platform: "AIRBNB" | "BOOKING";
      listings: number;
      withRecentSuccess: number;
      failing: number;
      lastSuccessAtIso: string | null;
    }[];
  };
  replacedExisting: boolean;
  error?: string;
}

/* ─────────────── occupancy ─────────────── */

export interface OccupancyBucket {
  roomNights: number;
  occupied: number;
  available: number;
  blocked: number;
  /** occupied / total, 0–100, rounded */
  occupancyPct: number;
  /** (occupied + blocked) / total, 0–100, rounded — the share genuinely off the market */
  unavailablePct: number;
}

export interface OccupancyWindow {
  windowDays: number;
  fromDate: string;
  toDate: string; // exclusive
  all: OccupancyBucket;
  weekday: OccupancyBucket;
  weekend: OccupancyBucket;
}

export interface OccupancyAnalytics {
  /** "snapshot" = read from the latest daily capture; "live" = no snapshot yet, computed from current canonical state */
  source: "snapshot" | "live";
  asOfDate: string; // capture date used, or today for live
  today: string; // Asia/Tbilisi civil "today"
  timezone: string;
  windows: OccupancyWindow[];
  // PRICING (later phase): occupancyPct is unweighted room-nights. ADR / RevPAR
  // need per-night rates (manual admin entry, a later phase) — not modelled here.
}

/* ─────────────── booking pace ─────────────── */

export type PaceWindowStatus = "ok" | "insufficient_history";

export interface PaceWindow {
  windowDays: number;
  status: PaceWindowStatus;
  /** present when status === "ok" */
  trailing?: {
    fromCaptureDate: string;
    toCaptureDate: string;
    flippedToBooked: number; // available/blocked -> occupied, for still-future nights
    flippedToAvailable: number; // occupied -> available/blocked (cancellations)
    net: number; // flippedToBooked - flippedToAvailable
  };
  /** the same measure over the immediately-prior equal-length period, when history allows */
  prior?: {
    fromCaptureDate: string;
    toCaptureDate: string;
    net: number;
  } | null;
  /** trailing.net - prior.net, when both exist */
  deltaVsPrior?: number | null;
  /** why this window can't be reported yet */
  needDays?: number;
  haveDays?: number;
}

export interface BookingPaceAnalytics {
  insufficientHistory: boolean;
  historyDays: number; // distinct successful snapshot days
  oldestCaptureDate: string | null;
  latestCaptureDate: string | null;
  windows: PaceWindow[];
  // PRICING (later phase): pace is in room-nights. A revenue-weighted pace needs rates.
}

/* ─────────────── lead time ─────────────── */

export interface LeadTimeAnalytics {
  available: boolean;
  /** why it's unavailable (always set when available === false) */
  reason?: string;
  /** fraction of counted reservations that carried a real creation timestamp */
  coverage?: number;
  sampleSize?: number;
  medianDays?: number | null;
  buckets?: { label: string; count: number }[];
}

/* ─────────────── data quality ─────────────── */

export interface DataQualityStatus {
  ok: boolean;
  hasAnySnapshot: boolean;
  lastRunAtIso: string | null;
  lastCaptureDate: string | null;
  lastStatus: string | null;
  ageHours: number | null;
  stale: boolean;
  historyDays: number;
  coverage: { airbnb: boolean; booking: boolean };
  recentRuns: {
    captureDate: string;
    status: string;
    roomNightsWritten: number;
    startedAtIso: string;
    airbnb: boolean;
    booking: boolean;
  }[];
}

/* ─────────────── combined (Overview section) ─────────────── */

export interface AnalyticsOverview {
  occupancy: OccupancyAnalytics;
  pace: BookingPaceAnalytics;
  leadTime: LeadTimeAnalytics;
  quality: DataQualityStatus;
}
