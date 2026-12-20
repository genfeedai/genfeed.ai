-- Target of the composite key that keeps a folded row in the organization of
-- the row that stands for it. `id` is already the primary key, so this index
-- can never fail; it only gives the foreign key a unique key to point at.
-- One concurrent build per migration avoids an implicit multi-statement transaction.
CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS "activities_id_organizationId_key"
ON "activities" ("id", "organizationId");
