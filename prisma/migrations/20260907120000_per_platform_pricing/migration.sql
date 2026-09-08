-- Per-platform manual pricing (Phase 2 extension). Additive only.
--
-- Airbnb and Booking.com prices become genuinely separate rows, each in its own
-- currency (Airbnb USD, Booking.com GEL by default — configurable per row and
-- per property). Nothing is ever converted or combined across currencies.
--
-- Safe migration path: there is no manual price data in any environment
-- (RoomPrice is empty in dev, test and production — verified before writing this
-- migration), so the NOT NULL columns below simply take their defaults. Any
-- pre-existing RoomPrice row would be treated as an Airbnb/USD price, which is
-- the historical single-currency assumption.

-- AlterTable: existing single price/currency becomes the per-platform defaults
ALTER TABLE "PropertyConfig" ADD COLUMN     "airbnbCurrency" TEXT NOT NULL DEFAULT 'USD';
ALTER TABLE "PropertyConfig" ADD COLUMN     "bookingCurrency" TEXT NOT NULL DEFAULT 'GEL';

-- AlterTable: a manual price is now keyed by (room, platform, date-range) and carries its own currency
ALTER TABLE "RoomPrice" ADD COLUMN     "platform" "Platform" NOT NULL DEFAULT 'AIRBNB';
ALTER TABLE "RoomPrice" ADD COLUMN     "currency" TEXT NOT NULL DEFAULT 'USD';

-- AlterTable: a recommendation is scoped to one platform's price (null => no price set on either)
ALTER TABLE "Recommendation" ADD COLUMN     "platform" "Platform";
ALTER TABLE "Recommendation" ADD COLUMN     "currency" TEXT;

-- CreateIndex
CREATE INDEX "RoomPrice_roomId_platform_idx" ON "RoomPrice"("roomId", "platform");
