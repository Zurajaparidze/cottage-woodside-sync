"use client";

/**
 * Design-system preview — NOT a product page.
 * Sample props only, for reviewing tokens + components in isolation.
 * Safe to delete once Phases 2–5 land.
 */
import {
  Activity,
  Bell,
  CalendarClock,
  Clock,
  DoorOpen,
  Percent,
  RefreshCw,
  TriangleAlert,
} from "lucide-react";
import {
  AlertCard,
  Brief,
  ChannelBadge,
  ConflictCard,
  MetricCard,
  OccupancyBar,
  RoomCard,
  SectionHeading,
  StatusBadge,
  Surface,
  SyncStatusIndicator,
  cn,
  type DayState,
} from "@/components/ds";

const SAMPLE_DAYS: DayState[] = "rr.rrr..r....rr.rrrr...r..rr..."
  .split("")
  .map((c) => (c === "r" ? "reserved" : c === "." ? "free" : "blocked"));

const SWATCHES: { group: string; items: { name: string; var: string; onDark?: boolean }[] }[] = [
  {
    group: "Dark surfaces",
    items: [
      { name: "charcoal — header / nav", var: "--charcoal", onDark: true },
      { name: "pine — cover / active", var: "--pine", onDark: true },
    ],
  },
  {
    group: "Sage family",
    items: [
      { name: "moss — text-bearing blocks", var: "--moss", onDark: true },
      { name: "sage — accent only (dividers, dots)", var: "--sage" },
      { name: "sage-wash — section tint", var: "--sage-wash" },
    ],
  },
  {
    group: "Light ground",
    items: [
      { name: "linen — page", var: "--linen" },
      { name: "card — warm ivory", var: "--card" },
      { name: "card-sunken", var: "--card-sunken" },
      { name: "border", var: "--border" },
    ],
  },
  {
    group: "Highlight / alert",
    items: [
      { name: "terracotta — attention", var: "--terracotta" },
      { name: "ochre — highlight", var: "--ochre" },
      { name: "danger — critical only", var: "--danger" },
    ],
  },
];

export default function DesignPreview() {
  return (
    <div className="min-h-screen bg-linen">
      {/* ── Dark header mock (Phase 2 builds the real one) ── */}
      <header className="flex items-center justify-between gap-4 bg-charcoal px-5 py-3.5 text-cream sm:px-8">
        <div className="flex items-center gap-3">
          <span className="grid h-8 w-8 place-items-center rounded-lg bg-cream/10 font-display text-sm font-semibold">
            CW
          </span>
          <div className="leading-tight">
            <div className="font-display text-[15px] font-medium">Cottage Woodside</div>
            <div className="text-[11px] text-cream-subtle">Mestia, Georgia</div>
          </div>
        </div>
        <div className="flex items-center gap-4">
          <SyncStatusIndicator status="healthy" className="hidden text-cream-muted sm:inline-flex" />
          <button className="inline-flex items-center gap-1.5 rounded-xl bg-cream px-3 py-1.5 text-xs font-semibold text-charcoal">
            <RefreshCw className="h-3.5 w-3.5" strokeWidth={2.5} /> Sync all
          </button>
          <Bell className="h-4 w-4 text-cream-muted" strokeWidth={2} />
        </div>
      </header>

      <main className="mx-auto max-w-5xl px-5 py-9 sm:px-8">
        <div className="mb-8 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="font-display text-[26px] font-medium text-ink">Design System</h1>
            <p className="mt-1 text-sm text-ink-muted">Phase 1 (v2) — bolder, editorial direction · sample data</p>
          </div>
          <StatusBadge tone="roadmap" icon={CalendarClock}>
            Preview route
          </StatusBadge>
        </div>

        {/* ── Brief / cover section ── */}
        <section className="mb-10">
          <SectionHeading title="Brief — cover section" hint="Color-blocked, sits above the operational card grid" />
          <Brief
            eyebrow="Tuesday · 9 September 2026"
            title="Two rooms open tonight, and one double-booking that needs you before check-in."
            stats={[
              { label: "Occupancy · next 30d", value: "61%" },
              { label: "Open conflicts", value: "1" },
              { label: "Available tonight", value: "2 / 5" },
            ]}
          />
          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            <Brief tone="moss" title="Moss block — sage family, cream text" stats={[{ label: "Nights synced", value: "412" }]} />
            <Brief tone="charcoal" title="Charcoal block variant" stats={[{ label: "Feeds", value: "12" }]} />
          </div>
        </section>

        {/* ── Tokens ── */}
        <section className="mb-10">
          <SectionHeading title="Colour tokens" hint="CSS variables in globals.css — Tailwind reads all of them" />
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {SWATCHES.map((g) => (
              <Surface key={g.group} className="p-4">
                <div className="mb-3 text-[11px] font-semibold uppercase tracking-[0.1em] text-ink-subtle">{g.group}</div>
                <div className="space-y-2.5">
                  {g.items.map((s) => (
                    <div key={s.var} className="flex items-center gap-2.5">
                      <span
                        className={cn("h-8 w-8 shrink-0 rounded-lg border", s.onDark ? "border-cream/20" : "border-border")}
                        style={{ background: `var(${s.var})` }}
                      />
                      <div className="min-w-0">
                        <div className="truncate text-xs font-medium text-ink">{s.name}</div>
                        <div className="font-mono text-[10px] text-ink-subtle">{s.var}</div>
                      </div>
                    </div>
                  ))}
                </div>
              </Surface>
            ))}
          </div>
        </section>

        {/* ── Type ── */}
        <section className="mb-10">
          <SectionHeading title="Typography" hint="Fraunces (editorial serif) for display + hero numbers · Inter for UI · tabular numerals" />
          <Surface className="space-y-4 p-6">
            <p className="font-display text-[40px] font-medium leading-[1.05] text-ink">
              72% occupied. 3 conflicts.
            </p>
            <p className="font-display text-2xl font-medium text-ink">Room status — next thirty days</p>
            <p className="max-w-xl text-sm text-ink-muted">
              Body and UI text stay in Inter — quiet, legible, out of the way. The serif carries the statements and the
              numbers, so a KPI reads like a headline, not a form field.
            </p>
            <p className="font-mono text-xs text-ink-subtle">ical.booking.com/…export · token 7f662ec6… · 2026-09-09</p>
          </Surface>
        </section>

        {/* ── MetricCard ── */}
        <section className="mb-10">
          <SectionHeading title="MetricCard" hint="Number is the hero — Fraunces, large, tabular. Same props as before." />
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <MetricCard label="Sync health" value="Healthy" tone="healthy" icon={Activity} emphasize sub="7 / 12 feeds ok" />
            <MetricCard
              label="Open conflicts"
              value="2"
              tone="critical"
              icon={TriangleAlert}
              emphasize
              sub="oldest 3h ago"
              href="/conflicts"
            />
            <MetricCard label="30-day occupancy" value="61%" tone="highlight" icon={Percent} sub="18 of ~30 nights" />
            <MetricCard label="Occupied today" value="3 / 5" tone="neutral" icon={DoorOpen} sub="2 rooms available" />
          </div>
        </section>

        {/* ── Badges + indicator ── */}
        <section className="mb-10 grid gap-4 lg:grid-cols-3">
          <Surface className="p-5">
            <div className="mb-3 text-[11px] font-semibold uppercase tracking-[0.1em] text-ink-subtle">StatusBadge</div>
            <div className="flex flex-wrap gap-2">
              <StatusBadge tone="healthy">Healthy</StatusBadge>
              <StatusBadge tone="warning">Outbound paused</StatusBadge>
              <StatusBadge tone="critical">Sync failed</StatusBadge>
              <StatusBadge tone="highlight">Sold out</StatusBadge>
              <StatusBadge tone="info" dot>
                4m ago
              </StatusBadge>
              <StatusBadge tone="roadmap">Roadmap</StatusBadge>
            </div>
          </Surface>
          <Surface className="p-5">
            <div className="mb-3 text-[11px] font-semibold uppercase tracking-[0.1em] text-ink-subtle">ChannelBadge</div>
            <div className="flex flex-wrap items-center gap-2">
              <ChannelBadge channel="AIRBNB" />
              <ChannelBadge channel="BOOKING" />
              <ChannelBadge channel="MANUAL" />
            </div>
          </Surface>
          <Surface className="p-5">
            <div className="mb-3 text-[11px] font-semibold uppercase tracking-[0.1em] text-ink-subtle">
              SyncStatusIndicator
            </div>
            <div className="flex flex-col gap-2.5">
              <SyncStatusIndicator status="healthy" />
              <SyncStatusIndicator status="degraded" issues={2} />
              <SyncStatusIndicator status="error" issues={5} />
            </div>
          </Surface>
        </section>

        {/* ── AlertCard ── */}
        <section className="mb-10">
          <SectionHeading title="AlertCard" hint="What happened · why it matters · one action" />
          <div className="space-y-4">
            <AlertCard
              tone="warning"
              title="Outbound sync is paused"
              what="Every /ical feed served to Airbnb and Booking.com is empty (fully available) regardless of internal state."
              why="a real block will not propagate to the channels while this is off."
              action={{ label: "Review in Settings", href: "/settings" }}
            />
            <AlertCard
              tone="critical"
              title="Booking.com feeds failing"
              what="All 5 Booking.com room feeds returned HTTP 400 on the last 3 sync passes."
              why="reservations made on Booking.com since 05:38 are not visible to the system."
              action={{ label: "Retry sync now", onClick: () => {} }}
              icon={Clock}
            />
          </div>
        </section>

        {/* ── ConflictCard ── */}
        <section className="mb-10">
          <SectionHeading title="ConflictCard" hint="Reads as an incident, not a table row" />
          <ConflictCard
            conflict={{
              id: "c1",
              roomName: "Room 3 — Cozy Forest Alpine",
              overlapStart: "2026-09-09",
              overlapEnd: "2026-09-10",
              detectedAt: "3h ago",
              sideA: { channel: "AIRBNB", label: "Reservation · Woodside #3", dates: "2026-09-09 → 2026-09-10" },
              sideB: { channel: "BOOKING", label: "Reservation · Upper Chalet – Room 3", dates: "2026-09-08 → 2026-09-11" },
            }}
            onResolve={() => {}}
          />
        </section>

        {/* ── RoomCard ── */}
        <section className="mb-10">
          <SectionHeading title="RoomCard" hint="One per physical room — 30-day bar from real AvailabilityBlock data" />
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <RoomCard name="Room 1 — Forest View" days={SAMPLE_DAYS} channels={["AIRBNB", "BOOKING"]} href="/calendar" />
            <RoomCard
              name="Room 4 — Scenic Mountain"
              days={SAMPLE_DAYS.map((d, i) => (i % 5 ? "free" : d))}
              channels={["BOOKING"]}
              href="/calendar"
            />
            <RoomCard
              name="Room 5 — Private Bath"
              days={SAMPLE_DAYS.map(() => "reserved")}
              channels={["AIRBNB", "BOOKING"]}
              href="/calendar"
            />
          </div>
          <Surface className="mt-4 p-4">
            <div className="mb-2 text-[11px] font-semibold uppercase tracking-[0.1em] text-ink-subtle">
              OccupancyBar — standalone (pine = reserved · ochre = blocked · hairline = free)
            </div>
            <OccupancyBar days={SAMPLE_DAYS} />
          </Surface>
        </section>
      </main>
    </div>
  );
}
