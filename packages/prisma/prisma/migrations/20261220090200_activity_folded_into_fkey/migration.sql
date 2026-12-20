-- A row can only fold into a row of its own organization. NOT VALID avoids
-- scanning the table; every stored value is null here and every later write is
-- checked. A later release may validate it. NO ACTION, because SET NULL would
-- clear "organizationId" too: activities are soft-deleted, never removed.
ALTER TABLE "activities"
  ADD CONSTRAINT "activities_foldedIntoId_organizationId_fkey"
  FOREIGN KEY ("foldedIntoId", "organizationId")
  REFERENCES "activities"("id", "organizationId")
  ON DELETE NO ACTION ON UPDATE NO ACTION NOT VALID;
