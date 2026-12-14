BEGIN;

-- The temporary default exists only inside this transaction during backfill.
ALTER TABLE "post_follow_ups" ADD COLUMN "destinationBrandId" TEXT NOT NULL DEFAULT '';
UPDATE "post_follow_ups" SET "destinationBrandId" = "brandId";
ALTER TABLE "post_follow_ups"
  ALTER COLUMN "destinationBrandId" DROP DEFAULT,
  DROP CONSTRAINT "post_follow_ups_credential_scope_fkey",
  ADD CONSTRAINT "post_follow_ups_destination_brand_check"
    CHECK ("destinationBrandId" = "brandId" OR "action" = 'quote'),
  ADD CONSTRAINT "post_follow_ups_credential_scope_fkey"
    FOREIGN KEY ("destinationCredentialId", "organizationId", "destinationBrandId")
    REFERENCES "credentials" ("id", "organizationId", "brandId")
    ON DELETE RESTRICT ON UPDATE RESTRICT DEFERRABLE INITIALLY IMMEDIATE;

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
