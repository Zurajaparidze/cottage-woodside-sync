/**
 * ┌─────────────────────────────────────────────────────────────────────────┐
 * │  PLACEHOLDER — NOT IMPLEMENTED. NOT WIRED UP. NEVER CONSTRUCTED OR       │
 * │  CALLED ANYWHERE IN THE CODEBASE.                                        │
 * └─────────────────────────────────────────────────────────────────────────┘
 *
 * Phase 3 ships NO automated market-data collection. Every `Competitor` and
 * every `CompetitorPriceObservation` is entered by hand by the admin. There is
 * deliberately no scraper, no unofficial API client, and no scheduled job — not
 * even a stub that runs.
 *
 * This interface only records the *shape* a future, genuinely compliant data
 * source could take — for example an official partner/affiliate API, a licensed
 * third-party market-data feed, or a manual CSV/spreadsheet importer the admin
 * runs themselves. Adopting any such provider would be a separate, deliberate
 * decision with its own compliance review; it is explicitly out of scope here.
 *
 * Building a collector against Airbnb / Booking.com pages or their private
 * endpoints is out of scope AND out of policy — do not add one.
 */
export interface CompliantMarketDataProvider {
  /** stable identifier, e.g. "official-partner-api" | "licensed-feed" | "manual-csv" */
  readonly id: string;
  readonly displayName: string;
  /**
   * Human-readable description of WHERE the data comes from and the licensing /
   * terms-of-service basis that makes using it compliant. Required so no
   * provider can be added without stating its legal footing.
   */
  readonly complianceBasis: string;

  /**
   * Would return observed competitor prices since a given date. Intentionally
   * typed to return `never`: there is no implementation, and none is expected in
   * this phase. A real implementation would map results onto
   * `CompetitorPriceObservation` rows via the normal admin-review flow.
   */
  fetchObservations(input: { since: string }): Promise<never>;
}
