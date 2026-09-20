-- Public, read-only, no-login calendar link (additive only).
--
-- Separate token from each listing's outboundToken (machine iCal import) —
-- this one gates a human-facing HTML page at /public-calendar/:token. Nullable:
-- no link exists until an admin generates one from Settings.

-- AlterTable
ALTER TABLE "PropertyConfig" ADD COLUMN     "publicCalendarToken" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "PropertyConfig_publicCalendarToken_key" ON "PropertyConfig"("publicCalendarToken");
