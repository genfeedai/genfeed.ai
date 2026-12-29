-- An agent's credit limits read the charges of all its runs, so the runs of one
-- strategy must be found without scanning the organization's run history.
-- Built without blocking writes; keep this as the migration's only statement.
CREATE INDEX CONCURRENTLY IF NOT EXISTS "workflow_executions_org_strategy_idx"
  ON "workflow_executions" ("organizationId", "strategyId")
  WHERE "strategyId" IS NOT NULL;
