-- "brandId" is nullable, and a unique index treats nulls as different, so the
-- brand key does not cover rows without a brand. This one does, before the
-- organization-wide key goes (#13110).
-- One concurrent build per migration avoids an implicit multi-statement transaction.
CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS "social_messages_unbranded_external_key"
ON "social_messages" ("organizationId", "platform", "externalMessageId")
WHERE "brandId" IS NULL;
