-- Two brands of one organization can hold the same platform comment: outbound for
-- one, inbound for the other. The stricter organization key stays until writers look
-- comments up by brand, so no existing row can break this one.
-- One concurrent build per migration avoids an implicit multi-statement transaction.
CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS "social_messages_brand_external_key"
ON "social_messages" ("organizationId", "brandId", "platform", "externalMessageId");
