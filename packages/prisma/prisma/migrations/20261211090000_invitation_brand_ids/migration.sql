-- Invitations carry the brands the invitee is given access to (#8600, part of #8573).
--
-- A new non-admin member used to land with a current brand they could not
-- reach until an admin edited them. The invitation now records the brand ids to
-- grant when it is accepted. The API validates them against the organization
-- before the row is written and again at acceptance.
--
-- Adding a column with a constant default does not rewrite the table and takes
-- only a brief lock, so nothing needs a backfill. Existing invitations read as
-- "no brand grant", which is what they did before.

ALTER TABLE "invitations"
  ADD COLUMN "brandIds" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
