-- AlterTable: outbound safety switch, defaults to paused (false)
ALTER TABLE "PropertyConfig" ADD COLUMN "outboundSyncEnabled" BOOLEAN NOT NULL DEFAULT false;
