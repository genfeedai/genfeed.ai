-- Target of the composite keys that keep a comment and its source post in one
-- organization. `id` is already the primary key, so this index can never fail.
-- One concurrent build per migration avoids an implicit multi-statement transaction.
CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS "source_posts_id_organizationId_key"
ON "source_posts" ("id", "organizationId");
