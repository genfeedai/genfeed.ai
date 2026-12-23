-- Charges attributed to a strategy without one of its runs (breakout
-- responses). The expression must match the spend query for Postgres to use it.
-- Built without blocking writes; keep this as the migration's only statement.
CREATE INDEX CONCURRENTLY IF NOT EXISTS "credit_transactions_org_attributed_strategy_idx"
  ON "credit_transactions" ("organizationId", (metadata #>> '{strategyBudgetAttribution,strategyId}'::text[]), "createdAt")
  WHERE (metadata #>> '{strategyBudgetAttribution,strategyId}'::text[]) IS NOT NULL;
