-- Keep this as the migration's only statement so Prisma runs CONCURRENTLY
-- outside a transaction block.
CREATE INDEX CONCURRENTLY IF NOT EXISTS "activities_folded_into_id_idx"
  ON "activities" ("foldedIntoId");
