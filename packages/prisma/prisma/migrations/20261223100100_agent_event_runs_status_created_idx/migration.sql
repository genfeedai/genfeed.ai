-- The sweep that wakes waiting events reads them by status across tenants.
-- Keep this as the migration's only statement so Prisma runs CONCURRENTLY
-- outside a transaction block.
CREATE INDEX CONCURRENTLY IF NOT EXISTS "agent_event_runs_status_created_idx"
  ON "agent_event_runs" ("status", "createdAt");
