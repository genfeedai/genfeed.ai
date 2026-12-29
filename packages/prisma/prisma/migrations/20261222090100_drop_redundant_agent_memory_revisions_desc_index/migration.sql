-- agent_memory_revisions_organizationId_memoryId_revision_idx repeats the key
-- columns of the unique index agent_memory_revisions_org_memory_revision_key.
-- Reads fix organizationId and memoryId, so a backward scan of the unique index
-- returns the newest revision first.
-- Keep this as the migration's only statement so Prisma runs CONCURRENTLY
-- outside a transaction block.
DROP INDEX CONCURRENTLY IF EXISTS "agent_memory_revisions_organizationId_memoryId_revision_idx";
