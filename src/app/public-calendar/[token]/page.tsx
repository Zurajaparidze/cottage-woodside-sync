import type { ReactNode } from "react";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { DateTime } from "luxon";
import { prisma } from "@/lib/prisma";
import { buildInventory, type InventoryDay, type RoomOccupancy } from "@/domain/inventory";
import { shiftIso, todayIso } from "@/lib/dates";
import { Surface, StatusBadge, ChannelBadge } from "@/components/ds";
import { parseLang, t, type Dict } from "@/lib/publicCalendarI18n";

export const dynamic = "force-dynamic";

const MONTH_RE = /^\d{4}-\d{2}$/;
const iso = (d: DateTime) => d.toISODate()!;

// ds.tsx is a "use client" module — its cn() export can only be passed to a
// Client Component, not called directly from this Server Component. This page
// otherwise only renders ds.tsx's components as JSX, which IS allowed.
const cn = (...parts: Array<string | false | null | undefined>): string => parts.filter(Boolean).join(" ");

interface PageProps {
  params: Promise<{ token: string }>;
  searchParams: Promise<{ month?: string; lang?: string }>;
}

export async function generateMetadata({ searchParams }: PageProps): Promise<Metadata> {
  const sp = await searchParams;
  return {
    title: t(parseLang(sp.lang)).title,
    // Overrides the root layout's description (which names the channels) —
    // this page must not mention Airbnb / Booking.com anywhere, including metadata.
    description: "Live room availability. No booking or platform details shown.",
    // A guessable-looking but unguessable link — keep it out of search indexes regardless.
    robots: { index: false, follow: false },
  };
}

/**
 * Public, read-only, no-login availability page — a shareable link, not the
 * operator dashboard. Gated purely by `token` matching PropertyConfig
 * (requirePageSession is never called; this route sits outside the (dash)
 * layout entirely, same trick /ical/* uses). Renders room name, available /
 * occupied, and — when occupied — which channel (Airbnb / Booking.com /
 * Manual) via the same ChannelBadge used on the dashboard; the source
 * platform is not sensitive. It never renders the guest, a listing name, a
 * reservation id, or any block/reservation reason or summary text — those
 * fields exist on buildInventory's result but are simply never read into
 * this view. Rendered under the root layout (its <html>/<body> and the
 * Fraunces/Inter fonts), not AppShell.
 */
export default async function PublicCalendarPage({ params, searchParams }: PageProps) {
  const { token } = await params;
  const sp = await searchParams;
  const lang = parseLang(sp.lang);
  const dict = t(lang);

  const cfg = await prisma.propertyConfig.findFirst({ where: { publicCalendarToken: token } });
  if (!cfg) notFound();

  const timezone = cfg.timezone;
  const todayInTz = todayIso(timezone);
  const monthParam = sp.month && MONTH_RE.test(sp.month) ? sp.month : todayInTz.slice(0, 7);
  const firstOfMonth = DateTime.fromISO(`${monthParam}-01`, { zone: "utc" });
  const anchor = firstOfMonth.isValid ? firstOfMonth : DateTime.fromISO(`${todayInTz.slice(0, 7)}-01`, { zone: "utc" });
  const safeMonthParam = anchor.toFormat("yyyy-LL");

  // Monday-first 6-week grid for the desktop/tablet view, same shape as the
  // internal Calendar's month view.
  const gridStart = anchor.minus({ days: anchor.weekday - 1 });
  const gridDays = Array.from({ length: 42 }, (_, i) => gridStart.plus({ days: i }));
  const gridStartIso = iso(gridStart);
  const gridEndIso = shiftIso(gridStartIso, 42);

  // The mobile view is a plain single-column list of just this month's real
  // days (no leading/trailing filler — a scrollable list has no use for them).
  const monthDays = Array.from({ length: anchor.daysInMonth ?? 30 }, (_, i) => anchor.plus({ days: i }));

  const inventory = await buildInventory(prisma, { from: gridStartIso, to: gridEndIso });
  const byDate = new Map(inventory.days.map((d) => [d.date, d]));

  const prevMonth = anchor.minus({ months: 1 }).toFormat("yyyy-LL");
  const nextMonth = anchor.plus({ months: 1 }).toFormat("yyyy-LL");
  const linkTo = (month: string, l: string) => `?month=${month}&lang=${l}`;

  const monthLabel = `${dict.months[anchor.month - 1]} ${anchor.year}`;
  const generatedAt = DateTime.now().setZone(timezone).toFormat("yyyy-LL-dd HH:mm");

  return (
    <div lang={lang} className="min-h-screen bg-linen">
      <main className="mx-auto max-w-3xl px-4 py-8 sm:px-6 sm:py-10">
        <header className="mb-6 flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-ink-subtle">{cfg.name}</p>
            <h1 className="mt-1 font-display text-[26px] font-medium tracking-tight text-ink">{dict.heading}</h1>
            <p className="mt-1.5 max-w-md text-sm text-ink-muted">{dict.intro}</p>
          </div>
          <nav aria-label="language" className="flex shrink-0 items-center gap-1 text-xs">
            <a
              href={linkTo(safeMonthParam, "ka")}
              className={cn(
                "rounded-lg border px-2.5 py-1.5 font-semibold transition-colors",
                lang === "ka" ? "border-pine bg-pine text-cream" : "border-border text-ink-muted hover:text-ink",
              )}
            >
              ქართული
            </a>
            <a
              href={linkTo(safeMonthParam, "en")}
              className={cn(
                "rounded-lg border px-2.5 py-1.5 font-semibold transition-colors",
                lang === "en" ? "border-pine bg-pine text-cream" : "border-border text-ink-muted hover:text-ink",
              )}
            >
              English
            </a>
          </nav>
        </header>

        <div className="mb-4 flex items-center justify-between gap-3">
          <a
            href={linkTo(prevMonth, lang)}
            className="rounded-xl border border-border bg-card px-3 py-2 text-xs font-semibold text-ink-muted transition-colors hover:text-ink"
          >
            {dict.prev}
          </a>
          <span className="font-display text-[17px] font-medium text-ink">{monthLabel}</span>
          <a
            href={linkTo(nextMonth, lang)}
            className="rounded-xl border border-border bg-card px-3 py-2 text-xs font-semibold text-ink-muted transition-colors hover:text-ink"
          >
            {dict.next}
          </a>
        </div>

        <div className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-ink-muted">
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-full bg-sage" /> {dict.legendAvailable}
          </span>
          <span>{dict.legendOccupied}</span>
        </div>

        <Surface className="overflow-hidden">
          {/* Desktop / tablet: the 7-column week grid. A day cell is too narrow for
              this content below ~640px (Tailwind `sm`) — phones get the list below instead. */}
          <div className="hidden sm:block" data-testid="desktop-grid">
            <div className="grid grid-cols-7 border-b border-border bg-surface-sunken/60 text-[10px] font-semibold uppercase tracking-[0.08em] text-ink-subtle">
              {dict.weekdays.map((d) => (
                <div key={d} className="px-1.5 py-2 text-center">
                  {d}
                </div>
              ))}
            </div>
            <div className="grid grid-cols-7">
              {gridDays.map((day) => {
                const dISO = iso(day);
                const inMonth = day.month === anchor.month;
                const inv = byDate.get(dISO);
                return (
                  <DayCell
                    key={dISO}
                    day={day}
                    inMonth={inMonth}
                    inv={inv}
                    soldOutLabel={dict.soldOut}
                    availableLabel={dict.nAvailable}
                  />
                );
              })}
            </div>
          </div>

          {/* Mobile: one full-width row per day, scrollable — no 7-up grid to overlap. */}
          <div className="divide-y divide-border sm:hidden" data-testid="mobile-day-list">
            {monthDays.map((day) => (
              <MobileDayRow key={iso(day)} day={day} inv={byDate.get(iso(day))} dict={dict} />
            ))}
          </div>
        </Surface>

        <p className="mt-6 text-xs text-ink-subtle">{dict.updatedAt(generatedAt)}</p>
      </main>
    </div>
  );
}

/**
 * A day cell in the 7-column desktop grid is only ~100px wide (max-w-3xl / 7),
 * shared between the date number and this badge — not enough room for
 * StatusBadge's icon + 11px text, which was wrapping the Georgian label
 * ("5 თავისუფალი") onto a second line inside the pill. This is a smaller,
 * icon-free, non-wrapping variant used ONLY here; MobileDayRow (full-width
 * rows, plenty of room) keeps the regular StatusBadge.
 */
function CompactDayBadge({ soldOut, children }: { soldOut: boolean; children: ReactNode }) {
  return (
    <span
      className={cn(
        "whitespace-nowrap rounded-full border px-1 py-0.5 text-[9px] font-semibold leading-none",
        soldOut ? "border-danger/35 bg-danger/12 text-danger" : "border-sage/45 bg-sage/22 text-pine",
      )}
    >
      {children}
    </span>
  );
}

function DayCell({
  day,
  inMonth,
  inv,
  soldOutLabel,
  availableLabel,
}: {
  day: DateTime;
  inMonth: boolean;
  inv: InventoryDay | undefined;
  soldOutLabel: string;
  availableLabel: (n: number) => string;
}) {
  return (
    <div className={cn("min-h-[104px] border-b border-r border-border p-1 last:border-r-0", !inMonth && "bg-surface-sunken/40")}>
      <div className="mb-1 flex items-center justify-between gap-1 px-0.5">
        <span className={cn("text-xs tabular-nums", inMonth ? "text-ink" : "text-ink-subtle")}>{day.day}</span>
        {inv ? <CompactDayBadge soldOut={inv.soldOut}>{inv.soldOut ? soldOutLabel : availableLabel(inv.availableCount)}</CompactDayBadge> : null}
      </div>
      <div className="space-y-0.5">
        {(inv?.rooms ?? []).map((room) => {
          const available = !room.occupiedBy || !room.occupiedBy.countsAsUnavailable;
          const source = room.occupiedBy?.source ?? null;
          return (
            <div key={room.roomId} className="flex items-center gap-1 truncate py-px text-[9px] leading-[13px] text-ink-muted">
              {available ? (
                <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-sage" />
              ) : source ? (
                <ChannelBadge channel={source} size="sm" />
              ) : (
                <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-ink-subtle" />
              )}
              <span className="truncate">{room.roomName.split(" — ")[0]}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/**
 * Mobile layout (< sm): one full-width row per day instead of a 7-column
 * grid — a day cell 1/7th of a 375–414px screen has no room for a date
 * number, a status badge, and five room rows without everything overlapping.
 * Each room gets its own wrapped chip, which is plenty of space for a room
 * name plus a full ChannelBadge.
 */
function MobileDayRow({ day, inv, dict }: { day: DateTime; inv: InventoryDay | undefined; dict: Dict }) {
  return (
    <div className="p-3" data-testid="mobile-day-row">
      <div className="flex items-center justify-between gap-2">
        <span className="font-display text-[15px] font-medium text-ink" data-testid="mobile-day-label">
          {dict.weekdays[day.weekday - 1]}, {day.day} {dict.months[day.month - 1]}
        </span>
        {inv ? (
          <StatusBadge tone={inv.soldOut ? "critical" : "healthy"} size="sm">
            <span data-testid="mobile-day-status">{inv.soldOut ? dict.soldOut : dict.nAvailable(inv.availableCount)}</span>
          </StatusBadge>
        ) : null}
      </div>
      <div className="mt-2 flex flex-wrap gap-1.5">
        {(inv?.rooms ?? []).map((room) => (
          <RoomChip key={room.roomId} room={room} />
        ))}
      </div>
    </div>
  );
}

function RoomChip({ room }: { room: RoomOccupancy }) {
  const available = !room.occupiedBy || !room.occupiedBy.countsAsUnavailable;
  const source = room.occupiedBy?.source ?? null;
  const label = room.roomName.split(" — ")[0];
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full border border-border bg-card py-1 pl-2.5 pr-1.5 text-xs text-ink-muted">
      {label}
      {available ? (
        <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-sage" />
      ) : source ? (
        <ChannelBadge channel={source} size="sm" />
      ) : (
        <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-ink-subtle" />
      )}
    </span>
  );
}
