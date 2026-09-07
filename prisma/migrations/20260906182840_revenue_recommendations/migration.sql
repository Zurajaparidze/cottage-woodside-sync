-- CreateEnum
CREATE TYPE "RecommendationKind" AS ENUM ('INCREASE_PRICE', 'DECREASE_PRICE', 'HOLD', 'INVESTIGATE');

-- CreateEnum
CREATE TYPE "RecommendationStatus" AS ENUM ('PENDING', 'APPROVED', 'DISMISSED', 'APPLIED_EXTERNALLY');

-- CreateEnum
CREATE TYPE "RecommendationConfidence" AS ENUM ('HIGH', 'MEDIUM', 'LOW');

-- CreateEnum
CREATE TYPE "RecommendationActionKind" AS ENUM ('GENERATED', 'APPROVED', 'DISMISSED', 'MARKED_APPLIED', 'REOPENED', 'SUPERSEDED');

-- CreateEnum
CREATE TYPE "DailyBriefStatus" AS ENUM ('OK', 'FALLBACK', 'SKIPPED');

-- AlterTable
ALTER TABLE "PropertyConfig" ADD COLUMN     "currency" TEXT NOT NULL DEFAULT 'USD';

-- CreateTable
CREATE TABLE "RoomPrice" (
    "id" TEXT NOT NULL,
    "roomId" TEXT NOT NULL,
    "amountMinor" INTEGER NOT NULL,
    "startDate" DATE,
    "endDate" DATE,
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "RoomPrice_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Recommendation" (
    "id" TEXT NOT NULL,
    "fingerprint" TEXT NOT NULL,
    "detector" TEXT NOT NULL,
    "kind" "RecommendationKind" NOT NULL,
    "status" "RecommendationStatus" NOT NULL DEFAULT 'PENDING',
    "roomId" TEXT,
    "roomName" TEXT,
    "stayDateStart" DATE NOT NULL,
    "stayDateEnd" DATE NOT NULL,
    "currentAmountMinor" INTEGER,
    "recommendedMinMinor" INTEGER,
    "recommendedMaxMinor" INTEGER,
    "estimateUnavailableReason" TEXT,
    "confidence" "RecommendationConfidence" NOT NULL,
    "confidenceScore" DOUBLE PRECISION NOT NULL,
    "signals" JSONB NOT NULL,
    "reasons" TEXT[],
    "impactMinMinor" INTEGER,
    "impactMaxMinor" INTEGER,
    "impactDisclaimer" TEXT NOT NULL,
    "generatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "supersededById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Recommendation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RecommendationAction" (
    "id" TEXT NOT NULL,
    "recommendationId" TEXT NOT NULL,
    "kind" "RecommendationActionKind" NOT NULL,
    "note" TEXT,
    "actorUserId" TEXT,
    "actorEmail" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RecommendationAction_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DailyBrief" (
    "id" TEXT NOT NULL,
    "briefDate" DATE NOT NULL,
    "status" "DailyBriefStatus" NOT NULL,
    "model" TEXT,
    "headline" TEXT,
    "topActions" JSONB,
    "opportunitySummary" TEXT,
    "freshnessNote" TEXT,
    "outboundPausedNotice" TEXT NOT NULL,
    "validationError" TEXT,
    "contextHash" TEXT,
    "generatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "DailyBrief_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "RoomPrice_roomId_idx" ON "RoomPrice"("roomId");

-- CreateIndex
CREATE INDEX "RoomPrice_roomId_startDate_endDate_idx" ON "RoomPrice"("roomId", "startDate", "endDate");

-- CreateIndex
CREATE UNIQUE INDEX "Recommendation_fingerprint_key" ON "Recommendation"("fingerprint");

-- CreateIndex
CREATE INDEX "Recommendation_status_idx" ON "Recommendation"("status");

-- CreateIndex
CREATE INDEX "Recommendation_stayDateStart_idx" ON "Recommendation"("stayDateStart");

-- CreateIndex
CREATE INDEX "Recommendation_generatedAt_idx" ON "Recommendation"("generatedAt");

-- CreateIndex
CREATE INDEX "Recommendation_expiresAt_idx" ON "Recommendation"("expiresAt");

-- CreateIndex
CREATE INDEX "RecommendationAction_recommendationId_idx" ON "RecommendationAction"("recommendationId");

-- CreateIndex
CREATE INDEX "RecommendationAction_createdAt_idx" ON "RecommendationAction"("createdAt");

-- CreateIndex
CREATE INDEX "DailyBrief_generatedAt_idx" ON "DailyBrief"("generatedAt");

-- CreateIndex
CREATE UNIQUE INDEX "DailyBrief_briefDate_key" ON "DailyBrief"("briefDate");

-- AddForeignKey
ALTER TABLE "RoomPrice" ADD CONSTRAINT "RoomPrice_roomId_fkey" FOREIGN KEY ("roomId") REFERENCES "Room"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RecommendationAction" ADD CONSTRAINT "RecommendationAction_recommendationId_fkey" FOREIGN KEY ("recommendationId") REFERENCES "Recommendation"("id") ON DELETE CASCADE ON UPDATE CASCADE;
