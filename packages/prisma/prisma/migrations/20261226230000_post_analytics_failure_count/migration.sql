-- Failed analytics collections in a row, which set the wait before the next one
-- (#12171). Expand only: a constant default, so the table is not rewritten and
-- the lock is brief. Give up rather than queue writes behind a long reader.
SET LOCAL lock_timeout = '5s';
ALTER TABLE "posts" ADD COLUMN IF NOT EXISTS "analyticsFailureCount" INTEGER NOT NULL DEFAULT 0;
