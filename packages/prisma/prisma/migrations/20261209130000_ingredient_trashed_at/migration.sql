-- Trash purge: stamp when a row moved to the Trash and when its files were
-- purged. Additive; safe during a rolling deploy.
--
-- `trashedAt` is written by a trigger rather than by each call site, because
-- `isDeleted` is flipped from many places (the Library, bulk delete, the broken
-- video purge, workers). It is set when `isDeleted` becomes true and cleared
-- when it becomes false.
--
-- Rows already in the Trash get `now()`, so they keep a full 30 days from the
-- deploy before their files are purged.

ALTER TABLE "ingredients" ADD COLUMN "trashedAt" TIMESTAMP(3);
ALTER TABLE "ingredients" ADD COLUMN "storagePurgedAt" TIMESTAMP(3);

UPDATE "ingredients" SET "trashedAt" = now() WHERE "isDeleted" = true;

CREATE FUNCTION "ingredients_trashed_at"() RETURNS trigger AS $$
BEGIN
  IF NEW."isDeleted" THEN
    IF TG_OP = 'INSERT' THEN
      NEW."trashedAt" := COALESCE(NEW."trashedAt", now());
    ELSE
      NEW."trashedAt" := now();
    END IF;
  ELSE
    NEW."trashedAt" := NULL;
  END IF;
  RETURN NEW;
END
$$ LANGUAGE plpgsql;

CREATE TRIGGER "ingredients_trashed_at_insert"
  BEFORE INSERT ON "ingredients"
  FOR EACH ROW
  WHEN (NEW."isDeleted" = true)
  EXECUTE FUNCTION "ingredients_trashed_at"();

CREATE TRIGGER "ingredients_trashed_at_update"
  BEFORE UPDATE OF "isDeleted" ON "ingredients"
  FOR EACH ROW
  WHEN (OLD."isDeleted" IS DISTINCT FROM NEW."isDeleted")
  EXECUTE FUNCTION "ingredients_trashed_at"();

-- The purge scans trashed rows whose files are still stored, oldest first.
CREATE INDEX "ingredients_trash_purge_idx"
  ON "ingredients" ("trashedAt")
  WHERE "isDeleted" = true AND "storagePurgedAt" IS NULL;
