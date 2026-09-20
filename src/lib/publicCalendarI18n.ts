/**
 * Tiny hand-rolled dictionary for the public, no-login availability page
 * (src/app/public-calendar/[token]/page.tsx). Deliberately not a library —
 * two flat string maps plus a lookup are all this page needs.
 */

export type PublicCalendarLang = "ka" | "en";
export const DEFAULT_LANG: PublicCalendarLang = "ka";

export function parseLang(raw: string | undefined): PublicCalendarLang {
  return raw === "en" ? "en" : DEFAULT_LANG;
}

interface Dict {
  title: string;
  heading: string;
  intro: string;
  legendAvailable: string;
  legendOccupied: string;
  soldOut: string;
  nAvailable: (n: number) => string;
  prev: string;
  next: string;
  /** Monday..Sunday, short form */
  weekdays: string[];
  /** January..December */
  months: string[];
  updatedAt: (when: string) => string;
}

const ka: Dict = {
  title: "Cottage Woodside — თავისუფალი ოთახები",
  heading: "თავისუფალი ოთახები",
  intro: "მხოლოდ ხელმისაწვდომობა — დაჯავშნის დეტალებისთვის დაგვიკავშირდით პირდაპირ.",
  legendAvailable: "თავისუფალია",
  legendOccupied: "დაკავებული ოთახები მითითებულია არხის მიხედვით (Airbnb / Booking.com / ხელით)",
  soldOut: "სავსეა",
  nAvailable: (n) => `${n} თავისუფალი`,
  prev: "‹ წინა",
  next: "შემდეგი ›",
  weekdays: ["ორშ", "სამშ", "ოთხშ", "ხუთშ", "პარ", "შაბ", "კვ"],
  months: [
    "იანვარი",
    "თებერვალი",
    "მარტი",
    "აპრილი",
    "მაისი",
    "ივნისი",
    "ივლისი",
    "აგვისტო",
    "სექტემბერი",
    "ოქტომბერი",
    "ნოემბერი",
    "დეკემბერი",
  ],
  updatedAt: (when) => `განახლებულია: ${when}`,
};

const en: Dict = {
  title: "Cottage Woodside — Room Availability",
  heading: "Room availability",
  intro: "This shows availability only — for booking details please contact us directly.",
  legendAvailable: "Available",
  legendOccupied: "Occupied rooms are labeled by channel (Airbnb / Booking.com / Manual)",
  soldOut: "Fully booked",
  nAvailable: (n) => `${n} available`,
  prev: "‹ Previous",
  next: "Next ›",
  weekdays: ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"],
  months: [
    "January",
    "February",
    "March",
    "April",
    "May",
    "June",
    "July",
    "August",
    "September",
    "October",
    "November",
    "December",
  ],
  updatedAt: (when) => `Updated: ${when}`,
};

const DICT: Record<PublicCalendarLang, Dict> = { ka, en };

export function t(lang: PublicCalendarLang): Dict {
  return DICT[lang];
}
