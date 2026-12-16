-- RD-03 part 2a: before "Needs you" ships, mark old replies and owner alerts as
-- handled, so day one does not list every reply/alert from the past. The last
-- 7 days stay "not handled": recent ones may still need the owner.
-- Raw SQL on purpose: updated_at is left alone (the dead-address rule reads it).
UPDATE "messages"
SET "handled_at" = now()
WHERE "handled_at" IS NULL
  AND (
    ("is_owner_alert" = false AND "replied_at" IS NOT NULL AND "replied_at" < now() - interval '7 days')
    OR ("is_owner_alert" = true AND COALESCE("sent_at", "created_at") < now() - interval '7 days')
  );
