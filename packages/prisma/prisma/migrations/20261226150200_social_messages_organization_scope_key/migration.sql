-- Target of the composite keys that point at a comment (its replies, bot activity,
-- metrics). `id` is already the primary key, so this index can never fail.
-- One concurrent build per migration avoids an implicit multi-statement transaction.
CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS "social_messages_id_organizationId_key"
ON "social_messages" ("id", "organizationId");
