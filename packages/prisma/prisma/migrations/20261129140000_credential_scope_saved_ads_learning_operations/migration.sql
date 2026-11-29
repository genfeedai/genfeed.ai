-- Two more tables name a credential by id, and now name only one of their own
-- organization, like the 26 tables of 20261129130100: saved_ads and
-- content_learning_operations. The key (credentials.id, organizationId) already
-- exists (20261129130000).
--
-- ON DELETE stays RESTRICT (SET NULL would also null the organization column);
-- credentials are soft-deleted only.
--
-- NOT VALID checks every new insert and every change to the key columns at once,
-- without scanning the table under a strong lock. Existing rows stay unchecked
-- until a later migration validates the key.
--
-- DEFERRABLE INITIALLY IMMEDIATE, so a brand relocation checks at commit.

ALTER TABLE "saved_ads"
  ADD CONSTRAINT "saved_ads_credential_org_fkey"
    FOREIGN KEY ("credentialId", "organizationId")
    REFERENCES "credentials" ("id", "organizationId")
    ON DELETE RESTRICT ON UPDATE CASCADE
    DEFERRABLE INITIALLY IMMEDIATE
    NOT VALID;

ALTER TABLE "content_learning_operations"
  ADD CONSTRAINT "content_learning_operations_credential_org_fkey"
    FOREIGN KEY ("credentialId", "organizationId")
    REFERENCES "credentials" ("id", "organizationId")
    ON DELETE RESTRICT ON UPDATE CASCADE
    DEFERRABLE INITIALLY IMMEDIATE
    NOT VALID;
