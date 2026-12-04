-- Hot-path index for organization workflow list reads ordered by most recently updated.
-- Keep this as the migration's only statement so Prisma runs CONCURRENTLY
-- outside a transaction block.
CREATE INDEX CONCURRENTLY IF NOT EXISTS "workflows_org_deleted_updated_at_idx"
  ON "workflows" ("organizationId", "isDeleted", "updatedAt" DESC);
