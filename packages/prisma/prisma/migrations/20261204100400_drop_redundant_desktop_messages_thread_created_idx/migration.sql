-- Strictly redundant leading prefix of desktop_messages_threadId_createdAt_id_idx
-- (("threadId", "createdAt", "id")).
-- Keep this as the migration's only statement so Prisma runs CONCURRENTLY
-- outside a transaction block.
DROP INDEX CONCURRENTLY IF EXISTS "desktop_messages_threadId_createdAt_idx";
