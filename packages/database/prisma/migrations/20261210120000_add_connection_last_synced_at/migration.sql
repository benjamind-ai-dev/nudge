-- AlterTable
ALTER TABLE "connections" ADD COLUMN     "last_synced_at" TIMESTAMPTZ;

-- Backfill: connections that are live today count as synced, so their
-- follow-ups keep sending. Reconnects clear this until the next sync finishes.
UPDATE "connections" SET "last_synced_at" = now() WHERE "status" = 'connected';
