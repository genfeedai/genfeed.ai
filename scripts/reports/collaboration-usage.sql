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
    -- An account tier can lag Stripe. Disagreement blocks classification
    -- instead of treating the old value as evidence of a paid entitlement.
    (a.id IS NOT NULL OR (o."billingAccountId" IS NULL AND l.n IS NULL))
      AND (a."planTier" IS NULL OR LOWER(a."planTier") = LOWER(COALESCE(s."subscriptionTier", 'free'))) AS consistent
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
), reservations AS (
  -- A second workspace invitation for the same person uses the same seat.
  SELECT w.scope, COUNT(DISTINCT LOWER(TRIM(i.email))) AS reserved
  FROM workspaces w JOIN invitations i ON i."organizationId" = w.id
  WHERE i.status IN ('pending', 'delivered') AND NOT i."isDeleted" AND i."expiresAt" > CURRENT_TIMESTAMP
    AND i."revokedAt" IS NULL AND i."acceptedAt" IS NULL
    AND NOT EXISTS (
      SELECT 1 FROM warmup_accounts h WHERE h."organizationId" = w.id
        AND h."invitationId" = i.id AND NOT h."isDeleted"
    )
    AND NOT EXISTS (
      SELECT 1 FROM people p JOIN users u ON u.id = p."userId"
      WHERE p.scope = w.scope AND LOWER(TRIM(u.email)) = LOWER(TRIM(i.email))
    )
  GROUP BY w.scope
), totals AS (
  SELECT w.scope, CASE WHEN BOOL_AND(w.consistent) AND COUNT(DISTINCT w.tier) = 1
    THEN MIN(w.tier) END AS tier,
    COUNT(DISTINCT w.id) AS organizations, COUNT(b.id) AS brands
  FROM workspaces w LEFT JOIN brands b ON b."organizationId" = w.id AND b."isActive" AND NOT b."isDeleted"
  GROUP BY w.scope
)
SELECT json_build_object('tier', tier, 'brands', brands, 'organizations', organizations,
  'editors', editors, 'reservedEditors', COALESCE(reserved, 0), 'accounts', COUNT(*))
FROM totals JOIN seats USING (scope) LEFT JOIN reservations USING (scope)
GROUP BY tier, brands, organizations, editors, reserved;
COMMIT;
