-- CreateEnum
CREATE TYPE "Platform" AS ENUM ('AIRBNB', 'BOOKING');

-- CreateEnum
CREATE TYPE "Source" AS ENUM ('AIRBNB', 'BOOKING', 'MANUAL');

-- CreateEnum
CREATE TYPE "ListingKind" AS ENUM ('AIRBNB_INDIVIDUAL', 'AIRBNB_COMBINED', 'BOOKING_ROOMTYPE');

-- CreateEnum
CREATE TYPE "AllocationMode" AS ENUM ('FIXED', 'POOL');

-- CreateEnum
CREATE TYPE "AllocationStrategy" AS ENUM ('LEAST_CONTENDED', 'MANUAL');

-- CreateEnum
CREATE TYPE "PooledAllocationStatus" AS ENUM ('PROVISIONAL', 'CONFIRMED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "ReservationStatus" AS ENUM ('CONFIRMED', 'BLOCKED', 'CANCELLED', 'UNKNOWN');

-- CreateEnum
CREATE TYPE "ReservationAllocationStatus" AS ENUM ('NOT_APPLICABLE', 'PROVISIONAL', 'CONFIRMED');

-- CreateEnum
CREATE TYPE "BlockReason" AS ENUM ('RESERVATION', 'MANUAL', 'IMPORTED_BLOCK', 'UNKNOWN');

-- CreateEnum
CREATE TYPE "ConflictStatus" AS ENUM ('OPEN', 'ACKNOWLEDGED', 'RESOLVED');

-- CreateEnum
CREATE TYPE "SyncTrigger" AS ENUM ('SCHEDULED', 'CRON', 'MANUAL_ALL', 'MANUAL_ROOM', 'MANUAL_FEED');

-- CreateEnum
CREATE TYPE "SyncRunStatus" AS ENUM ('RUNNING', 'SUCCESS', 'PARTIAL', 'FAILED');

-- CreateEnum
CREATE TYPE "SyncEventLevel" AS ENUM ('INFO', 'WARN', 'ERROR');

-- CreateEnum
CREATE TYPE "NotificationKind" AS ENUM ('SYNC_FAILURE', 'INVALID_FEED', 'SOURCE_UNREACHABLE', 'CONFLICT_DETECTED', 'RESERVATION_ADDED', 'RESERVATION_CANCELLED', 'NO_SYNC_TIMEOUT', 'POOL_REALLOCATED', 'POOL_UNVERIFIED_ECHO');

-- CreateTable
CREATE TABLE "PropertyConfig" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "timezone" TEXT NOT NULL DEFAULT 'Asia/Tbilisi',
    "pollIntervalSeconds" INTEGER NOT NULL DEFAULT 180,
    "minStayDefault" INTEGER,
    "bufferDaysBefore" INTEGER NOT NULL DEFAULT 0,
    "bufferDaysAfter" INTEGER NOT NULL DEFAULT 0,
    "noSyncAlertMinutes" INTEGER NOT NULL DEFAULT 30,
    "conflictWidensBlocks" BOOLEAN NOT NULL DEFAULT true,
    "unknownStatusBlocks" BOOLEAN NOT NULL DEFAULT true,
    "poolAutoReallocateProvisional" BOOLEAN NOT NULL DEFAULT true,
    "truncatedFeedDropPct" INTEGER NOT NULL DEFAULT 50,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PropertyConfig_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Room" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "description" TEXT,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Room_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ListingMapping" (
    "id" TEXT NOT NULL,
    "platform" "Platform" NOT NULL,
    "kind" "ListingKind" NOT NULL,
    "listingName" TEXT NOT NULL,
    "allocationMode" "AllocationMode" NOT NULL DEFAULT 'FIXED',
    "poolUnitsPerBooking" INTEGER,
    "icalImportUrlEnc" BYTEA NOT NULL,
    "icalImportUrlIv" BYTEA NOT NULL,
    "icalImportUrlTag" BYTEA NOT NULL,
    "icalImportUrlHint" TEXT NOT NULL,
    "outboundToken" TEXT NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ListingMapping_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ListingRoom" (
    "listingId" TEXT NOT NULL,
    "roomId" TEXT NOT NULL,

    CONSTRAINT "ListingRoom_pkey" PRIMARY KEY ("listingId","roomId")
);

-- CreateTable
CREATE TABLE "FeedState" (
    "listingId" TEXT NOT NULL,
    "lastFetchAt" TIMESTAMP(3),
    "lastSuccessAt" TIMESTAMP(3),
    "lastEtag" TEXT,
    "lastModified" TEXT,
    "lastBodyHash" TEXT,
    "lastEventCount" INTEGER,
    "consecutiveFailures" INTEGER NOT NULL DEFAULT 0,
    "nextFetchAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastError" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FeedState_pkey" PRIMARY KEY ("listingId")
);

-- CreateTable
CREATE TABLE "PooledAllocation" (
    "id" TEXT NOT NULL,
    "sourceListingId" TEXT NOT NULL,
    "sourceEventGroupId" TEXT NOT NULL,
    "externalUid" TEXT NOT NULL,
    "startDate" DATE NOT NULL,
    "endDate" DATE NOT NULL,
    "requiredRoomCount" INTEGER NOT NULL,
    "candidateRoomIds" TEXT[],
    "allocatedRoomIds" TEXT[],
    "status" "PooledAllocationStatus" NOT NULL DEFAULT 'PROVISIONAL',
    "strategy" "AllocationStrategy" NOT NULL DEFAULT 'LEAST_CONTENDED',
    "allocatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "allocatedByUserId" TEXT,
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PooledAllocation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Reservation" (
    "id" TEXT NOT NULL,
    "roomId" TEXT NOT NULL,
    "source" "Source" NOT NULL,
    "sourceListingId" TEXT,
    "externalUid" TEXT NOT NULL,
    "sourceEventGroupId" TEXT NOT NULL,
    "pooledAllocationId" TEXT,
    "allocationStatus" "ReservationAllocationStatus" NOT NULL DEFAULT 'NOT_APPLICABLE',
    "startDate" DATE NOT NULL,
    "endDate" DATE NOT NULL,
    "status" "ReservationStatus" NOT NULL,
    "summary" TEXT,
    "description" TEXT,
    "icalCreatedAt" TIMESTAMP(3),
    "icalLastModifiedAt" TIMESTAMP(3),
    "fingerprint" TEXT NOT NULL,
    "isEchoSuppressed" BOOLEAN NOT NULL DEFAULT false,
    "firstSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "cancelledAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Reservation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AvailabilityBlock" (
    "id" TEXT NOT NULL,
    "roomId" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "reason" "BlockReason" NOT NULL,
    "primaryReservationId" TEXT,
    "contributingCount" INTEGER NOT NULL DEFAULT 1,
    "computedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AvailabilityBlock_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FeedFingerprint" (
    "id" TEXT NOT NULL,
    "fingerprint" TEXT NOT NULL,
    "originSource" "Source" NOT NULL,
    "originListingId" TEXT,
    "originExternalUid" TEXT NOT NULL,
    "canonicalGroupId" TEXT NOT NULL,
    "emittedToListingIds" TEXT[],
    "active" BOOLEAN NOT NULL DEFAULT true,
    "firstEmittedAt" TIMESTAMP(3),
    "lastSeenEchoAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FeedFingerprint_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Conflict" (
    "id" TEXT NOT NULL,
    "roomId" TEXT NOT NULL,
    "reservationAId" TEXT NOT NULL,
    "reservationBId" TEXT NOT NULL,
    "overlapStart" DATE NOT NULL,
    "overlapEnd" DATE NOT NULL,
    "status" "ConflictStatus" NOT NULL DEFAULT 'OPEN',
    "note" TEXT,
    "detectedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "resolvedAt" TIMESTAMP(3),

    CONSTRAINT "Conflict_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SyncRun" (
    "id" TEXT NOT NULL,
    "trigger" "SyncTrigger" NOT NULL,
    "listingId" TEXT,
    "roomId" TEXT,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" TIMESTAMP(3),
    "status" "SyncRunStatus" NOT NULL DEFAULT 'RUNNING',
    "feedsAttempted" INTEGER NOT NULL DEFAULT 0,
    "feedsSucceeded" INTEGER NOT NULL DEFAULT 0,
    "changesDetected" INTEGER NOT NULL DEFAULT 0,
    "conflictsDetected" INTEGER NOT NULL DEFAULT 0,
    "feedsRegenerated" INTEGER NOT NULL DEFAULT 0,
    "error" TEXT,

    CONSTRAINT "SyncRun_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SyncEvent" (
    "id" TEXT NOT NULL,
    "syncRunId" TEXT,
    "listingId" TEXT,
    "roomId" TEXT,
    "level" "SyncEventLevel" NOT NULL DEFAULT 'INFO',
    "type" TEXT NOT NULL,
    "message" TEXT NOT NULL,
    "data" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SyncEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Notification" (
    "id" TEXT NOT NULL,
    "kind" "NotificationKind" NOT NULL,
    "level" "SyncEventLevel" NOT NULL DEFAULT 'WARN',
    "title" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "data" JSONB,
    "listingId" TEXT,
    "roomId" TEXT,
    "readAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Notification_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AppUser" (
    "id" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "passwordHash" TEXT NOT NULL,
    "displayName" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AppUser_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Room_slug_key" ON "Room"("slug");

-- CreateIndex
CREATE INDEX "Room_sortOrder_idx" ON "Room"("sortOrder");

-- CreateIndex
CREATE UNIQUE INDEX "ListingMapping_outboundToken_key" ON "ListingMapping"("outboundToken");

-- CreateIndex
CREATE INDEX "ListingMapping_platform_idx" ON "ListingMapping"("platform");

-- CreateIndex
CREATE UNIQUE INDEX "ListingMapping_platform_listingName_key" ON "ListingMapping"("platform", "listingName");

-- CreateIndex
CREATE INDEX "ListingRoom_roomId_idx" ON "ListingRoom"("roomId");

-- CreateIndex
CREATE INDEX "FeedState_nextFetchAt_idx" ON "FeedState"("nextFetchAt");

-- CreateIndex
CREATE UNIQUE INDEX "PooledAllocation_sourceEventGroupId_key" ON "PooledAllocation"("sourceEventGroupId");

-- CreateIndex
CREATE INDEX "PooledAllocation_sourceListingId_idx" ON "PooledAllocation"("sourceListingId");

-- CreateIndex
CREATE INDEX "PooledAllocation_status_idx" ON "PooledAllocation"("status");

-- CreateIndex
CREATE INDEX "PooledAllocation_startDate_endDate_idx" ON "PooledAllocation"("startDate", "endDate");

-- CreateIndex
CREATE INDEX "Reservation_roomId_idx" ON "Reservation"("roomId");

-- CreateIndex
CREATE INDEX "Reservation_source_idx" ON "Reservation"("source");

-- CreateIndex
CREATE INDEX "Reservation_externalUid_idx" ON "Reservation"("externalUid");

-- CreateIndex
CREATE INDEX "Reservation_status_idx" ON "Reservation"("status");

-- CreateIndex
CREATE INDEX "Reservation_startDate_idx" ON "Reservation"("startDate");

-- CreateIndex
CREATE INDEX "Reservation_endDate_idx" ON "Reservation"("endDate");

-- CreateIndex
CREATE INDEX "Reservation_fingerprint_idx" ON "Reservation"("fingerprint");

-- CreateIndex
CREATE INDEX "Reservation_sourceEventGroupId_idx" ON "Reservation"("sourceEventGroupId");

-- CreateIndex
CREATE INDEX "Reservation_createdAt_idx" ON "Reservation"("createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "Reservation_sourceListingId_externalUid_roomId_key" ON "Reservation"("sourceListingId", "externalUid", "roomId");

-- CreateIndex
CREATE INDEX "AvailabilityBlock_date_idx" ON "AvailabilityBlock"("date");

-- CreateIndex
CREATE UNIQUE INDEX "AvailabilityBlock_roomId_date_key" ON "AvailabilityBlock"("roomId", "date");

-- CreateIndex
CREATE UNIQUE INDEX "FeedFingerprint_fingerprint_key" ON "FeedFingerprint"("fingerprint");

-- CreateIndex
CREATE INDEX "FeedFingerprint_canonicalGroupId_idx" ON "FeedFingerprint"("canonicalGroupId");

-- CreateIndex
CREATE INDEX "FeedFingerprint_active_idx" ON "FeedFingerprint"("active");

-- CreateIndex
CREATE INDEX "Conflict_roomId_idx" ON "Conflict"("roomId");

-- CreateIndex
CREATE INDEX "Conflict_status_idx" ON "Conflict"("status");

-- CreateIndex
CREATE INDEX "Conflict_detectedAt_idx" ON "Conflict"("detectedAt");

-- CreateIndex
CREATE UNIQUE INDEX "Conflict_reservationAId_reservationBId_key" ON "Conflict"("reservationAId", "reservationBId");

-- CreateIndex
CREATE INDEX "SyncRun_startedAt_idx" ON "SyncRun"("startedAt");

-- CreateIndex
CREATE INDEX "SyncRun_status_idx" ON "SyncRun"("status");

-- CreateIndex
CREATE INDEX "SyncEvent_syncRunId_idx" ON "SyncEvent"("syncRunId");

-- CreateIndex
CREATE INDEX "SyncEvent_type_idx" ON "SyncEvent"("type");

-- CreateIndex
CREATE INDEX "SyncEvent_createdAt_idx" ON "SyncEvent"("createdAt");

-- CreateIndex
CREATE INDEX "Notification_createdAt_idx" ON "Notification"("createdAt");

-- CreateIndex
CREATE INDEX "Notification_readAt_idx" ON "Notification"("readAt");

-- CreateIndex
CREATE UNIQUE INDEX "AppUser_email_key" ON "AppUser"("email");

-- AddForeignKey
ALTER TABLE "ListingRoom" ADD CONSTRAINT "ListingRoom_listingId_fkey" FOREIGN KEY ("listingId") REFERENCES "ListingMapping"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ListingRoom" ADD CONSTRAINT "ListingRoom_roomId_fkey" FOREIGN KEY ("roomId") REFERENCES "Room"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FeedState" ADD CONSTRAINT "FeedState_listingId_fkey" FOREIGN KEY ("listingId") REFERENCES "ListingMapping"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PooledAllocation" ADD CONSTRAINT "PooledAllocation_sourceListingId_fkey" FOREIGN KEY ("sourceListingId") REFERENCES "ListingMapping"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Reservation" ADD CONSTRAINT "Reservation_roomId_fkey" FOREIGN KEY ("roomId") REFERENCES "Room"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Reservation" ADD CONSTRAINT "Reservation_sourceListingId_fkey" FOREIGN KEY ("sourceListingId") REFERENCES "ListingMapping"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Reservation" ADD CONSTRAINT "Reservation_pooledAllocationId_fkey" FOREIGN KEY ("pooledAllocationId") REFERENCES "PooledAllocation"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AvailabilityBlock" ADD CONSTRAINT "AvailabilityBlock_roomId_fkey" FOREIGN KEY ("roomId") REFERENCES "Room"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AvailabilityBlock" ADD CONSTRAINT "AvailabilityBlock_primaryReservationId_fkey" FOREIGN KEY ("primaryReservationId") REFERENCES "Reservation"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Conflict" ADD CONSTRAINT "Conflict_roomId_fkey" FOREIGN KEY ("roomId") REFERENCES "Room"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Conflict" ADD CONSTRAINT "Conflict_reservationAId_fkey" FOREIGN KEY ("reservationAId") REFERENCES "Reservation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Conflict" ADD CONSTRAINT "Conflict_reservationBId_fkey" FOREIGN KEY ("reservationBId") REFERENCES "Reservation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SyncEvent" ADD CONSTRAINT "SyncEvent_syncRunId_fkey" FOREIGN KEY ("syncRunId") REFERENCES "SyncRun"("id") ON DELETE SET NULL ON UPDATE CASCADE;
