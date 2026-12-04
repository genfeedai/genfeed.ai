-- Hot-path index for post activity trail lookups scoped by organization and
-- entityId, ordered newest-first with id tie-breaker.
-- Keep this as the migration's only statement so Prisma runs CONCURRENTLY
-- outside a transaction block.
CREATE INDEX CONCURRENTLY IF NOT EXISTS "activities_org_entity_deleted_created_id_idx"
  ON "activities" ("organizationId", "entityId", "isDeleted", "createdAt" DESC, "id" DESC);
