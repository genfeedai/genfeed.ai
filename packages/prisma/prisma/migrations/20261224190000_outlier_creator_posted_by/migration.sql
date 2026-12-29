-- Whether an outlier library account is a creator or a brand (#12356). Expand
-- only: one nullable column.
ALTER TABLE "outlier_creators" ADD COLUMN IF NOT EXISTS "postedBy" TEXT;

-- Until this release every model answer was cut off before its first word and
-- stored as "no niche" for good. Clear those, so each creator is asked once
-- with a request that can be answered. Hand-listed and hashtag niches stay.
UPDATE "outlier_creators"
  SET "nicheSource" = NULL, "nicheCheckedAt" = NULL
  WHERE "nicheSource" = 'model' AND cardinality("nicheTags") = 0;
