-- AlterTable
ALTER TABLE "sequences" ADD COLUMN "is_default" BOOLEAN NOT NULL DEFAULT false;

-- Deploying this must not change who gets emailed. Customers are NOT touched:
-- relationship tiers stay a routing layer (override -> tier sequence -> default).
--
-- Default follow-up = the sequence wired to the business's default relationship tier
-- (same business only), preferring an active one, like the old findDefaultTierSequenceId.
-- A business with no default tier, or whose default tier has no (usable) sequence, gets NO
-- default: it was skipped before and stays skipped. DISTINCT ON keeps one row per business
-- even if several tiers are flagged default, so the unique index below cannot be violated.
UPDATE "sequences" s
SET "is_default" = true
FROM (
  SELECT DISTINCT ON (t."business_id") ts."id" AS "id"
  FROM "relationship_tiers" t
  JOIN "sequences" ts
    ON ts."id" = t."sequence_id"
   AND ts."business_id" = t."business_id"
  WHERE t."is_default" = true
  ORDER BY t."business_id", ts."is_active" DESC, t."sort_order" ASC, t."created_at" ASC, t."id" ASC
) pick
WHERE s."id" = pick."id";

-- At most one default per business, enforced by the database.
CREATE UNIQUE INDEX "sequences_one_default_per_business"
  ON "sequences" ("business_id")
  WHERE "is_default";
