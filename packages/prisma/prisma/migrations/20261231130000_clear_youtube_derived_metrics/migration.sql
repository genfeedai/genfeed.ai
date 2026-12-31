-- Google does not permit metrics Genfeed calculates from YouTube data, so the
-- ones already stored are cleared (#15317). YouTube's own counters stay.
UPDATE "post_analytics" SET "engagementRate" = 0
WHERE "platform" = 'YOUTUBE' AND "engagementRate" <> 0;

UPDATE "content_performance"
SET "engagementRate" = NULL,
    "performanceScore" = NULL,
    "data" = "data" - 'engagementRate' - 'performanceScore'
WHERE lower("platform") = 'youtube';

UPDATE "outlier_post_performances"
SET "outlierRatio" = NULL, "outlierTier" = NULL, "isDeleted" = true
WHERE lower("platform") = 'youtube';

UPDATE "outlier_baseline_snapshots"
SET "medianViews" = NULL, "isDeleted" = true
WHERE lower("platform") = 'youtube';

DELETE FROM "outlier_posts" WHERE lower("platform") = 'youtube';

UPDATE "outlier_creators" SET "medianViews" = NULL
WHERE lower("platform") = 'youtube' AND "medianViews" IS NOT NULL;

UPDATE "trends"
SET "viralityScore" = 0, "data" = "data" - 'growthRate'
WHERE lower("platform") = 'youtube';

UPDATE "trending_videos"
SET "data" = "data" - 'engagementRate' - 'velocity' - 'viralScore'
WHERE lower(COALESCE("platform", "data"->>'platform')) = 'youtube';

UPDATE "trend_source_references" SET "latestTrendViralityScore" = 0
WHERE lower("platform") = 'youtube';
