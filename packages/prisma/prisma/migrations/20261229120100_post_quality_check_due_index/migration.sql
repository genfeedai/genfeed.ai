-- The check looks once a minute for posts that changed since their last check.
-- Built without blocking post writes; keep this as the migration's only statement.
-- If interrupted, inspect pg_index.indisvalid and run
-- DROP INDEX CONCURRENTLY "posts_quality_check_due_idx" before retrying: IF NOT
-- EXISTS would silently keep an unusable index. Then run
-- `prisma migrate resolve --rolled-back 20261229120100_post_quality_check_due_index`
-- before `prisma migrate deploy` to clear Prisma's failed-migration record.
CREATE INDEX CONCURRENTLY "posts_quality_check_due_idx"
  ON "posts" ("updatedAt")
  WHERE "isDeleted" = false
    AND "targetExecutionState" IN ('draft', 'scheduled', 'paused');
