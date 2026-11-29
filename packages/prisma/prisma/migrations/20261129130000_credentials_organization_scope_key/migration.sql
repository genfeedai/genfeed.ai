-- Target of the composite keys that keep a row's credential inside its own
-- organization: foreign keys reference (id, organizationId). `id` is already
-- the primary key, so this index can never fail. Expand only.
-- One concurrent build per migration avoids an implicit multi-statement transaction.
CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS "credentials_id_organizationId_key"
ON "credentials" ("id", "organizationId");
