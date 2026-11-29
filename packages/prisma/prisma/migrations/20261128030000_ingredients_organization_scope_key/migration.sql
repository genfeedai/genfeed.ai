-- Target of the composite key that keeps a post's media inside the post's
-- organization: `post_ingredients` will reference (id, organizationId). `id` is
-- already the primary key, so this index can never fail; it only gives the
-- foreign key a unique key to point at. Expand only.
-- One concurrent build per migration avoids an implicit multi-statement transaction.
CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS "ingredients_id_organizationId_key"
ON "ingredients" ("id", "organizationId");
