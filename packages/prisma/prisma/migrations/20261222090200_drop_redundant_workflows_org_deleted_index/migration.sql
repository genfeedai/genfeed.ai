-- workflows_organizationId_isDeleted_idx is the leading prefix of
-- workflows_org_deleted_updated_at_idx. It was added to give a Serializable
-- re-check an index path; the longer index and the
-- (organizationId, brandId, isDeleted) index both still do.
-- Keep this as the migration's only statement so Prisma runs CONCURRENTLY
-- outside a transaction block.
DROP INDEX CONCURRENTLY IF EXISTS "workflows_organizationId_isDeleted_idx";
