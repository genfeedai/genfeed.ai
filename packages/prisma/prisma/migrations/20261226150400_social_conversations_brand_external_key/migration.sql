-- The same rule for threads. The stricter organization key stays until writers look
-- threads up by brand, so no existing row can break this one.
-- One concurrent build per migration avoids an implicit multi-statement transaction.
CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS "social_conversations_brand_external_key"
ON "social_conversations" ("organizationId", "brandId", "platform", "externalConversationId");
