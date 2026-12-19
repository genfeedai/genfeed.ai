-- Which row of the activity feed stands for this one (issue #13774). Nullable
-- with no default, so adding it rewrites nothing. The key is NOT VALID to avoid
-- scanning the table; every stored value is null here and every later write is
-- checked. A later release may validate it.
ALTER TABLE "activities" ADD COLUMN IF NOT EXISTS "foldedIntoId" TEXT;

ALTER TABLE "activities"
  ADD CONSTRAINT "activities_foldedIntoId_fkey"
  FOREIGN KEY ("foldedIntoId") REFERENCES "activities"("id")
  ON DELETE SET NULL ON UPDATE CASCADE NOT VALID;
