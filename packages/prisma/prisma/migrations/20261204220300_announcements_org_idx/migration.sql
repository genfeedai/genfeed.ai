-- Index for organization-scoped announcement lookups.
-- Keep this as the migration's only statement so Prisma runs CONCURRENTLY
-- outside a transaction block.
CREATE INDEX CONCURRENTLY IF NOT EXISTS "announcements_organizationId_idx"
  ON "announcements" ("organizationId");
