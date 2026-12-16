-- RD-03 part 2a: Home "Needs you" — the owner marks a reply or a call reminder handled.
-- Nullable, no default, no backfill: existing rows read as "not handled yet".
ALTER TABLE "messages" ADD COLUMN "handled_at" TIMESTAMPTZ;
