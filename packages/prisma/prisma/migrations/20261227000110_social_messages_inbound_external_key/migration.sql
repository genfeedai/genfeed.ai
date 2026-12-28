-- A comment is received once per organization, even when two of its brands
-- connected the same account: this keeps that rule of the organization-wide key
-- for received comments, before the key goes (#13110).
-- One concurrent build per migration avoids an implicit multi-statement transaction.
CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS "social_messages_inbound_external_key"
ON "social_messages" ("organizationId", "platform", "externalMessageId")
WHERE "direction" = 'inbound';
