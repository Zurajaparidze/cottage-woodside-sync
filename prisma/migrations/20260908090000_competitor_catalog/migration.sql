-- Market intelligence: comparable-competitor catalog (Phase 3). Additive only.
--
-- COMPLIANCE: this catalog is entered by hand by the admin. There is no scraper,
-- no unofficial API call, and no scheduled collector. A competitor's price
-- history (CompetitorPriceObservation) is append-only and grows only when the
-- admin logs a new observation.
--
-- Nothing in Phase 0/1/2 is touched — these are new enums / tables / indexes.

-- CreateEnum
CREATE TYPE "CompetitorTier" AS ENUM ('PRIMARY', 'SECONDARY');

-- CreateEnum
CREATE TYPE "PriceSegment" AS ENUM ('BUDGET', 'MID', 'PREMIUM');

-- CreateTable
CREATE TABLE "Competitor" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "sourceUrl" TEXT,
    "sourceNote" TEXT,
    "locationNote" TEXT,
    "distanceKm" DOUBLE PRECISION,
    "propertyType" TEXT,
    "bedrooms" INTEGER,
    "capacity" INTEGER,
    "amenities" TEXT[],
    "rating" DOUBLE PRECISION,
    "reviewCount" INTEGER,
    "priceSegment" "PriceSegment",
    "tier" "CompetitorTier" NOT NULL DEFAULT 'SECONDARY',
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "pinned" BOOLEAN NOT NULL DEFAULT false,
    "manualPriority" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Competitor_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CompetitorPriceObservation" (
    "id" TEXT NOT NULL,
    "competitorId" TEXT NOT NULL,
    "amountMinor" INTEGER NOT NULL,
    "currency" TEXT NOT NULL,
    "observedOn" DATE NOT NULL,
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CompetitorPriceObservation_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Competitor_enabled_idx" ON "Competitor"("enabled");

-- CreateIndex
CREATE INDEX "CompetitorPriceObservation_competitorId_observedOn_idx" ON "CompetitorPriceObservation"("competitorId", "observedOn");

-- AddForeignKey
ALTER TABLE "CompetitorPriceObservation" ADD CONSTRAINT "CompetitorPriceObservation_competitorId_fkey" FOREIGN KEY ("competitorId") REFERENCES "Competitor"("id") ON DELETE CASCADE ON UPDATE CASCADE;
