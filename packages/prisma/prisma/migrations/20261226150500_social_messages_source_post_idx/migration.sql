-- Supports the foreign key on the same columns, added in 20261226150900.
-- One concurrent build per migration avoids an implicit multi-statement transaction.
CREATE INDEX CONCURRENTLY IF NOT EXISTS "social_messages_source_post_idx"
ON "social_messages" ("sourcePostId", "organizationId");
