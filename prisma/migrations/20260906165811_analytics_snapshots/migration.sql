-- CreateEnum
CREATE TYPE "SnapshotTrigger" AS ENUM ('CRON', 'MANUAL', 'BACKFILL');

-- CreateEnum
CREATE TYPE "SnapshotState" AS ENUM ('OCCUPIED', 'AVAILABLE', 'BLOCKED');

-- CreateEnum
CREATE TYPE "SnapshotConfidence" AS ENUM ('HIGH', 'MEDIUM', 'LOW');

-- CreateTable
CREATE TABLE "SnapshotRun" (
    "id" TEXT NOT NULL,
    "captureDate" DATE NOT NULL,
    "trigger" "SnapshotTrigger" NOT NULL DEFAULT 'CRON',
    "status" "SyncRunStatus" NOT NULL DEFAULT 'RUNNING',
    "windowDays" INTEGER NOT NULL,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" TIMESTAMP(3),
    "roomNightsWritten" INTEGER NOT NULL DEFAULT 0,
    "daysWritten" INTEGER NOT NULL DEFAULT 0,
    "roomsWritten" INTEGER NOT NULL DEFAULT 0,
    "airbnbCoverage" BOOLEAN NOT NULL DEFAULT false,
    "bookingCoverage" BOOLEAN NOT NULL DEFAULT false,
    "sourceCoverage" JSONB,
    "error" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SnapshotRun_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AvailabilitySnapshot" (
    "id" TEXT NOT NULL,
    "snapshotRunId" TEXT NOT NULL,
    "captureDate" DATE NOT NULL,
    "roomId" TEXT NOT NULL,
    "roomName" TEXT NOT NULL,
    "stayDate" DATE NOT NULL,
    "state" "SnapshotState" NOT NULL,
    "occupancyCategory" TEXT,
    "sourcePlatform" "Source",
    "confidence" "SnapshotConfidence" NOT NULL DEFAULT 'HIGH',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AvailabilitySnapshot_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "SnapshotRun_startedAt_idx" ON "SnapshotRun"("startedAt");

-- CreateIndex
CREATE INDEX "SnapshotRun_status_idx" ON "SnapshotRun"("status");

-- CreateIndex
CREATE UNIQUE INDEX "SnapshotRun_captureDate_key" ON "SnapshotRun"("captureDate");

-- CreateIndex
CREATE INDEX "AvailabilitySnapshot_captureDate_stayDate_idx" ON "AvailabilitySnapshot"("captureDate", "stayDate");

-- CreateIndex
CREATE INDEX "AvailabilitySnapshot_stayDate_idx" ON "AvailabilitySnapshot"("stayDate");

-- CreateIndex
CREATE INDEX "AvailabilitySnapshot_snapshotRunId_idx" ON "AvailabilitySnapshot"("snapshotRunId");

-- CreateIndex
CREATE UNIQUE INDEX "AvailabilitySnapshot_captureDate_roomId_stayDate_key" ON "AvailabilitySnapshot"("captureDate", "roomId", "stayDate");

-- AddForeignKey
ALTER TABLE "AvailabilitySnapshot" ADD CONSTRAINT "AvailabilitySnapshot_snapshotRunId_fkey" FOREIGN KEY ("snapshotRunId") REFERENCES "SnapshotRun"("id") ON DELETE CASCADE ON UPDATE CASCADE;
