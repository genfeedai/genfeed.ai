-- Index for organization-scoped content score lookups.
-- Keep this as the migration's only statement so Prisma runs CONCURRENTLY
-- outside a transaction block.
CREATE INDEX CONCURRENTLY IF NOT EXISTS "content_scores_organizationId_idx"
  ON "content_scores" ("organizationId");
