-- Point-in-time impact estimate. No customer identifiers leave Postgres.
-- psql -XqAt -v ON_ERROR_STOP=1 -f scripts/reports/collaboration-usage.sql | bun scripts/pricing/collaboration-impact.ts
-- Use a read-only connection. Repeat daily for the comparison window.
BEGIN READ ONLY;
-- Match resolveBillingAccountAccessInternal. A direct pointer takes precedence.
-- Count links before checking account liveness so ambiguous links stay unresolved.
WITH links AS (
  SELECT "organizationId", COUNT(*) AS n, MIN("billingAccountId") AS account_id
  FROM billing_account_organizations
  WHERE NOT "isDeleted" AND status = 'LINKED'
  GROUP BY "organizationId"
), workspaces AS (
  SELECT o.id, o."userId", COALESCE('account:' || a.id, 'org:' || o.id) AS scope,
    LOWER(COALESCE(s."subscriptionTier", 'free')) AS tier,
    a.id IS NOT NULL OR (o."billingAccountId" IS NULL AND l.n IS NULL) AS consistent
  FROM organizations o
  LEFT JOIN organization_settings s ON s."organizationId" = o.id
  LEFT JOIN links l ON l."organizationId" = o.id
  LEFT JOIN billing_accounts a ON NOT a."isDeleted"
    AND a.id = COALESCE(o."billingAccountId", CASE WHEN l.n = 1 THEN l.account_id END)
  WHERE NOT o."isDeleted"
), people AS (
  SELECT scope, "userId" FROM workspaces
  UNION
  SELECT w.scope, m."userId" FROM workspaces w JOIN members m ON m."organizationId" = w.id
  WHERE m."isActive" AND NOT m."isDeleted"
), seats AS (
  SELECT scope, COUNT(*) AS editors FROM people GROUP BY scope
), totals AS (
  SELECT w.scope, CASE WHEN BOOL_AND(w.consistent) AND COUNT(DISTINCT w.tier) = 1
    THEN MIN(w.tier) END AS tier,
    COUNT(DISTINCT w.id) AS organizations, COUNT(b.id) AS brands
  FROM workspaces w LEFT JOIN brands b ON b."organizationId" = w.id AND b."isActive" AND NOT b."isDeleted"
  GROUP BY w.scope
)
SELECT json_build_object('tier', tier, 'brands', brands, 'organizations', organizations,
  'editors', editors, 'accounts', COUNT(*))
FROM totals JOIN seats USING (scope)
GROUP BY tier, brands, organizations, editors;
COMMIT;
