-- Reconcile the stored rank of outlier posts (#12378). During the rollout of
-- 20261205200000_outlier_posts_rank_ratio the previous release could still add
-- a post with no rank, or change "outlierRatio" and leave the old rank behind;
-- that backfill only repaired ranks of 0. Every release from v0.3.14 on writes
-- both columns, so this sets each differing row to the score the writer stores
-- (OUTLIER_RANK_RATIO_CAP, 100). Data only, and a second run changes nothing.

UPDATE "outlier_posts"
  SET "rankRatio" = LEAST("outlierRatio", 100)
  WHERE "rankRatio" IS DISTINCT FROM LEAST("outlierRatio", 100);
