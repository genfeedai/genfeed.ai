-- Same as "social_messages_unbranded_external_key", for threads (#13110).
-- One concurrent build per migration avoids an implicit multi-statement transaction.
CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS "social_conversations_unbranded_external_key"
ON "social_conversations" ("organizationId", "platform", "externalConversationId")
WHERE "brandId" IS NULL;
