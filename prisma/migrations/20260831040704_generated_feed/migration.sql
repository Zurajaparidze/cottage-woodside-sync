-- CreateTable
CREATE TABLE "GeneratedFeed" (
    "listingId" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "ranges" JSONB NOT NULL,
    "etag" TEXT NOT NULL,
    "generatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "GeneratedFeed_pkey" PRIMARY KEY ("listingId")
);

-- AddForeignKey
ALTER TABLE "GeneratedFeed" ADD CONSTRAINT "GeneratedFeed_listingId_fkey" FOREIGN KEY ("listingId") REFERENCES "ListingMapping"("id") ON DELETE CASCADE ON UPDATE CASCADE;
