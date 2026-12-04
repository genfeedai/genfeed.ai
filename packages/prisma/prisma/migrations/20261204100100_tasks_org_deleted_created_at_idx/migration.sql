-- Hot-path index for organization task list reads ordered newest-first.
-- Keep this as the migration's only statement so Prisma runs CONCURRENTLY
-- outside a transaction block.
CREATE INDEX CONCURRENTLY IF NOT EXISTS "tasks_org_deleted_created_at_idx"
  ON "tasks" ("organizationId", "isDeleted", "createdAt" DESC);
