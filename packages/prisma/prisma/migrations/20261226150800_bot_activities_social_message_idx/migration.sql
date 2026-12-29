-- Supports the foreign key on the same columns, added in 20261226150900.
-- One concurrent build per migration avoids an implicit multi-statement transaction.
CREATE INDEX CONCURRENTLY IF NOT EXISTS "bot_activities_social_message_idx"
ON "bot_activities" ("socialMessageId", "organizationId");
