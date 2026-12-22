-- api_keys_keyFingerprint_idx is the leading column of
-- api_keys_keyFingerprint_isRevoked_idx.
-- Keep this as the migration's only statement so Prisma runs CONCURRENTLY
-- outside a transaction block.
DROP INDEX CONCURRENTLY IF EXISTS "api_keys_keyFingerprint_idx";
