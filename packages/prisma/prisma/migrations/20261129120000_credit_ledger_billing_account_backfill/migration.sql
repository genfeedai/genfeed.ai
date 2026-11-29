-- Grants, resets and refunds were written without the billing account their
-- wallet belongs to, so the ledger of a shared account was split across rows
-- that no account could find. The credits meter totals the wallet's ledger;
-- every row now carries the account it landed in. Backfill the rows written
-- before that: attribute each untagged row to its organization's current
-- account. Idempotent (only untagged rows) and tenant-safe (a row only ever
-- takes the account of its own organization).
UPDATE "credit_transactions" AS ct
SET "billingAccountId" = o."billingAccountId"
FROM "organizations" AS o
WHERE ct."billingAccountId" IS NULL
  AND o."id" = ct."organizationId"
  AND o."billingAccountId" IS NOT NULL;
