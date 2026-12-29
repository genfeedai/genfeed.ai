BEGIN;
SET LOCAL lock_timeout = '5s';

-- What the free check of a scheduled post, or one waiting for approval, found,
-- and the "updatedAt" of the post it looked at. Null means not checked yet.
ALTER TABLE "posts"
  ADD COLUMN IF NOT EXISTS "qualityCheck" JSONB,
  ADD COLUMN IF NOT EXISTS "qualityCheckedAt" TIMESTAMP(3);

COMMIT;
