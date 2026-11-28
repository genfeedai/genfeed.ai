-- A post links only media of its own organization. The link already carries the
-- post's organization (`post_ingredients.organizationId`); both foreign keys now
-- include it, so the database refuses a link whose media or post belongs to
-- another organization, whatever code wrote it.
--
-- Added NOT VALID: enforced for every new write at once, without scanning the
-- live tables under a strong lock. A later migration validates existing rows.
--
-- DEFERRABLE INITIALLY IMMEDIATE, like the other organization-scoped keys
-- (20261011120000_defer_org_scoped_foreign_keys): a brand relocation moves the
-- post, its media and the links in one transaction, and checks at commit.
ALTER TABLE "post_ingredients"
  DROP CONSTRAINT IF EXISTS "post_ingredients_postId_fkey",
  DROP CONSTRAINT IF EXISTS "post_ingredients_ingredientId_fkey";

ALTER TABLE "post_ingredients"
  ADD CONSTRAINT "post_ingredients_postId_organizationId_fkey"
    FOREIGN KEY ("postId", "organizationId")
    REFERENCES "posts" ("id", "organizationId")
    ON DELETE CASCADE ON UPDATE CASCADE
    DEFERRABLE INITIALLY IMMEDIATE
    NOT VALID,
  ADD CONSTRAINT "post_ingredients_ingredientId_organizationId_fkey"
    FOREIGN KEY ("ingredientId", "organizationId")
    REFERENCES "ingredients" ("id", "organizationId")
    ON DELETE CASCADE ON UPDATE CASCADE
    DEFERRABLE INITIALLY IMMEDIATE
    NOT VALID;
