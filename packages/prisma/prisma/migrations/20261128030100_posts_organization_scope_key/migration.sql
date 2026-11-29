-- Same as ingredients: the unique key `post_ingredients` will reference so a
-- link can only name a post of the organization stamped on the link. `id` is
-- already the primary key, so this index can never fail. Expand only.
-- One concurrent build per migration avoids an implicit multi-statement transaction.
CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS "posts_id_organizationId_key"
ON "posts" ("id", "organizationId");
