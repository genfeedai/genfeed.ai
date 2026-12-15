-- Install the insert default before releasing the schema lock. Only existing
-- rows see the temporary value. The original credential key stays in force.
BEGIN;
ALTER TABLE "post_follow_ups" ADD COLUMN "destinationBrandId" TEXT NOT NULL DEFAULT '';
ALTER TABLE "post_follow_ups" ALTER COLUMN "destinationBrandId" DROP DEFAULT;

-- An omitted destination means the source brand, including during rollout.
-- The composite foreign key still verifies the account against both scopes.
CREATE FUNCTION post_follow_up_default_destination() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  NEW."destinationBrandId" := NEW."brandId";
  RETURN NEW;
END;
$$;

CREATE TRIGGER post_follow_up_default_destination
  BEFORE INSERT ON "post_follow_ups"
  FOR EACH ROW WHEN (NEW."destinationBrandId" IS NULL)
  EXECUTE FUNCTION post_follow_up_default_destination();

COMMIT;

-- Keep the row updates outside both exclusive schema changes.
BEGIN;
UPDATE "post_follow_ups" SET "destinationBrandId" = "brandId"
WHERE "destinationBrandId" = '';
COMMIT;

-- Swap the keys atomically. New writes are checked immediately.
BEGIN;
ALTER TABLE "post_follow_ups"
  DROP CONSTRAINT "post_follow_ups_credential_scope_fkey",
  ADD CONSTRAINT "post_follow_ups_destination_brand_check"
    CHECK ("destinationBrandId" = "brandId" OR "action" = 'quote') NOT VALID,
  ADD CONSTRAINT "post_follow_ups_credential_scope_fkey"
    FOREIGN KEY ("destinationCredentialId", "organizationId", "destinationBrandId")
    REFERENCES "credentials" ("id", "organizationId", "brandId")
    ON DELETE RESTRICT ON UPDATE RESTRICT DEFERRABLE INITIALLY IMMEDIATE NOT VALID;

COMMIT;

-- Historical rows were covered by the original same-brand key during
-- backfill. Validate both new constraints in a later release once this
-- migration has shipped, per the migration safety policy.
