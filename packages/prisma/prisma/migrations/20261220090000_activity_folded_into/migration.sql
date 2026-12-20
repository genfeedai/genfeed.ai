-- Which row of the activity feed stands for this one (issue #13774). Nullable
-- with no default, so adding it rewrites nothing.
ALTER TABLE "activities" ADD COLUMN IF NOT EXISTS "foldedIntoId" TEXT;
