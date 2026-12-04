-- Composite index for active API key fingerprint lookups on every API-key request.
-- Keep this as the migration's only statement so Prisma runs CONCURRENTLY
-- outside a transaction block.
CREATE INDEX CONCURRENTLY IF NOT EXISTS "api_keys_keyFingerprint_isRevoked_idx"
  ON "api_keys" ("keyFingerprint", "isRevoked");
