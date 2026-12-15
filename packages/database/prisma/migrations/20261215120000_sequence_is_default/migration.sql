-- AlterTable
ALTER TABLE "sequences" ADD COLUMN "is_default" BOOLEAN NOT NULL DEFAULT false;

-- Deploying this must not change who gets emailed.
--
-- 1. Default follow-up = the sequence wired to the business's default relationship
--    tier (same business only). A business with no default tier, or whose default
--    tier has no sequence, gets NO default: it was skipped before and stays skipped.
--    DISTINCT ON keeps one row per business even if several tiers are flagged default,
--    so the unique index below cannot be violated.
UPDATE "sequences" s
SET "is_default" = true
FROM (
  SELECT DISTINCT ON (t."business_id") t."sequence_id" AS "id"
  FROM "relationship_tiers" t
  JOIN "sequences" ts
    ON ts."id" = t."sequence_id"
   AND ts."business_id" = t."business_id"
  WHERE t."is_default" = true
    AND t."sequence_id" IS NOT NULL
  ORDER BY t."business_id", t."sort_order" ASC, t."created_at" ASC, t."id" ASC
) pick
WHERE s."id" = pick."id";

-- 2. Keep tier routing alive now that tiers are no longer read: every customer with
--    no override whose tier has a (same-business) sequence that differs from the
--    business's new default gets that sequence as their override. A paused tier
--    sequence becomes a paused override, which resolves to "don't follow up", exactly
--    as the worker treated it before.
UPDATE "customers" c
SET "sequence_id" = t."sequence_id"
FROM "relationship_tiers" t
JOIN "sequences" ts
  ON ts."id" = t."sequence_id"
 AND ts."business_id" = t."business_id"
WHERE c."sequence_id" IS NULL
  AND c."relationship_tier_id" = t."id"
  AND c."business_id" = t."business_id"
  AND t."sequence_id" IS NOT NULL
  AND ts."is_default" = false;

-- 3. At most one default per business, enforced by the database.
CREATE UNIQUE INDEX "sequences_one_default_per_business"
  ON "sequences" ("business_id")
  WHERE "is_default";
