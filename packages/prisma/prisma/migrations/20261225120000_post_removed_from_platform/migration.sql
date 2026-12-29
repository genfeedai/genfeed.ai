-- When a published post was first missing on its network, and when it was
-- confirmed removed (#12171). Expand only: two nullable columns, no backfill.
ALTER TABLE "posts" ADD COLUMN IF NOT EXISTS "missingFromPlatformSince" TIMESTAMP(3);
ALTER TABLE "posts" ADD COLUMN IF NOT EXISTS "removedFromPlatformAt" TIMESTAMP(3);
