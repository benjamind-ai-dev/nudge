-- AlterTable
ALTER TABLE "sequences" ADD COLUMN "is_default" BOOLEAN NOT NULL DEFAULT false;

-- Backfill: every business that has sequences gets exactly one default.
-- Preference order per business:
--   1. the sequence wired to the business's default relationship tier
--   2. else the oldest active sequence
--   3. else the oldest sequence of any state
-- DISTINCT ON picks one row per business, so the unique index below cannot be violated.
UPDATE "sequences" s
SET "is_default" = true
FROM (
  SELECT DISTINCT ON (s2."business_id") s2."id"
  FROM "sequences" s2
  LEFT JOIN "relationship_tiers" t
    ON t."sequence_id" = s2."id"
   AND t."business_id" = s2."business_id"
   AND t."is_default" = true
  ORDER BY
    s2."business_id",
    (t."id" IS NOT NULL) DESC,
    s2."is_active" DESC,
    s2."created_at" ASC,
    s2."id" ASC
) pick
WHERE s."id" = pick."id";

-- At most one default per business, enforced by the database.
CREATE UNIQUE INDEX "sequences_one_default_per_business"
  ON "sequences" ("business_id")
  WHERE "is_default";
