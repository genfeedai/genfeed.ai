-- Same as "social_messages_inbound_external_key", for the threads the inbox
-- shows (#13110).
-- One concurrent build per migration avoids an implicit multi-statement transaction.
CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS "social_conversations_inbox_external_key"
ON "social_conversations" ("organizationId", "platform", "externalConversationId")
WHERE "isInboxVisible";
