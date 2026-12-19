-- Which row of the activity feed stands for this one (issue #13774). Nullable
-- with no default, so adding it rewrites nothing; every stored value is null,
-- so the foreign key has nothing to check.
ALTER TABLE "activities" ADD COLUMN IF NOT EXISTS "foldedIntoId" TEXT;

ALTER TABLE "activities"
  ADD CONSTRAINT "activities_foldedIntoId_fkey"
  FOREIGN KEY ("foldedIntoId") REFERENCES "activities"("id")
  ON DELETE SET NULL ON UPDATE CASCADE NOT VALID;

ALTER TABLE "activities" VALIDATE CONSTRAINT "activities_foldedIntoId_fkey";
