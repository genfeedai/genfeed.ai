-- The comment that replaces a reply stored in "source_posts" (#13112), and when the
-- reply was hidden because of it. An undo restores only rows with "replacedAt".
-- Nullable without a default, so the table is not rewritten.
BEGIN;
-- A waiting ALTER TABLE blocks every later query on the table: give up instead.
SET LOCAL lock_timeout = '5s';
ALTER TABLE "source_posts"
  ADD COLUMN IF NOT EXISTS "replacedByMessageId" TEXT,
  ADD COLUMN IF NOT EXISTS "replacedAt" TIMESTAMP(3);
COMMIT;
