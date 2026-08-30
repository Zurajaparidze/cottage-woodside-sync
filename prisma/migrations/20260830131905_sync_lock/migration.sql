-- CreateTable
CREATE TABLE "SyncLock" (
    "id" INTEGER NOT NULL DEFAULT 1,
    "holder" TEXT,
    "acquiredAt" TIMESTAMP(3),

    CONSTRAINT "SyncLock_pkey" PRIMARY KEY ("id")
);
