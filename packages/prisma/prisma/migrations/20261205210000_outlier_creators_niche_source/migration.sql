-- Niche of an outlier library creator (#12356). Expand only: two nullable
-- columns on outlier_creators. nicheTags already exists.
--   nicheSource: seed | rules | model, where the tags came from.
--   nicheCheckedAt: when the one model call for the creator ran.

ALTER TABLE "outlier_creators"
  ADD COLUMN IF NOT EXISTS "nicheSource" TEXT,
  ADD COLUMN IF NOT EXISTS "nicheCheckedAt" TIMESTAMP(3);

-- Creators already on the hand list keep their tags as seeds.
UPDATE "outlier_creators"
  SET "nicheSource" = 'seed'
  WHERE cardinality("nicheTags") > 0 AND "nicheSource" IS NULL;

CREATE INDEX IF NOT EXISTS "outlier_creators_nicheSource_nicheCheckedAt_idx"
  ON "outlier_creators" ("nicheSource", "nicheCheckedAt");
