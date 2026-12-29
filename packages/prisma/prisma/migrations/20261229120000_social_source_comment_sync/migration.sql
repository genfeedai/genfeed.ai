-- How far the comments on an account's own native X posts were read (#13111).
-- Nullable without a default, so the table is not rewritten.
BEGIN;
-- A waiting ALTER TABLE blocks every later query on the table: give up instead.
SET LOCAL lock_timeout = '5s';
ALTER TABLE "social_sources" ADD COLUMN IF NOT EXISTS "commentSync" JSONB;
COMMIT;
