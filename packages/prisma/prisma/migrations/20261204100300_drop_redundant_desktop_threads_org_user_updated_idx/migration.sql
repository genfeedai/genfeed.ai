-- Strictly redundant prefix of desktop_threads_org_user_updated_at_id_idx
-- (("organization_id", "user_id", "updatedAt", "id")): Postgres scans that
-- B-tree backward for updatedAt DESC.
-- Keep this as the migration's only statement so Prisma runs CONCURRENTLY
-- outside a transaction block.
DROP INDEX CONCURRENTLY IF EXISTS "desktop_threads_organization_id_user_id_updatedAt_idx";
