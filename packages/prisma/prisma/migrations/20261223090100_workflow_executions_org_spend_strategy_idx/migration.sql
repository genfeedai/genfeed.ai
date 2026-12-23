-- The runs a strategy's runs started, which spend toward the same limits. The
-- expression must match the spend query for Postgres to use the index.
-- Built without blocking writes; keep this as the migration's only statement.
CREATE INDEX CONCURRENTLY IF NOT EXISTS "workflow_executions_org_spend_strategy_idx"
  ON "workflow_executions" ("organizationId", (result #>> '{metadata,spendStrategyId}'::text[]))
  WHERE (result #>> '{metadata,spendStrategyId}'::text[]) IS NOT NULL;
