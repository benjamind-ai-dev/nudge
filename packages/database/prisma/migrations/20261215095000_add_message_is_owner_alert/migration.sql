ALTER TABLE "messages" ADD COLUMN "is_owner_alert" BOOLEAN NOT NULL DEFAULT false;

-- Backfill: emails sent by owner-alert steps before this column existed.
UPDATE "messages" m
SET "is_owner_alert" = true
FROM "sequence_steps" s
WHERE m."sequence_step_id" = s."id"
  AND s."is_owner_alert" = true
  AND m."channel" = 'email';
