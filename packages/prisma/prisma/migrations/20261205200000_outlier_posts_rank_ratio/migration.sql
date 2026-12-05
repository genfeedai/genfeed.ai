-- Default order of the outlier library (#12355): the multiple counts up to a
-- cap (OUTLIER_RANK_RATIO_CAP, 100), then views decide. Expand only: one
-- defaulted column, a backfill of the small outlier_posts table and one index.
-- outlier_posts_list_idx is left in place for the code still running during
-- the deploy; a later migration drops it.

ALTER TABLE "outlier_posts"
  ADD COLUMN IF NOT EXISTS "rankRatio" DOUBLE PRECISION NOT NULL DEFAULT 0;

UPDATE "outlier_posts"
  SET "rankRatio" = LEAST("outlierRatio", 100)
  WHERE "rankRatio" = 0;

CREATE INDEX IF NOT EXISTS "outlier_posts_rank_idx"
  ON "outlier_posts" ("isDeleted", "platform", "outlierTier", "rankRatio" DESC, "views" DESC);
