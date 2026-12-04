-- Hot-path index for organization asset list reads filtering live rows ordered by most recently updated.
-- Keep this as the migration's only statement so Prisma runs CONCURRENTLY
-- outside a transaction block.
CREATE INDEX CONCURRENTLY IF NOT EXISTS "assets_parent_org_deleted_updated_at_idx"
  ON "assets" ("parentOrgId", "isDeleted", "updatedAt" DESC);
