-- A row names only a persona or article of its own organization. Each foreign key
-- below now includes the organization column the row already carries, so the
-- database refuses a link across organizations, whatever code wrote it.
--
-- Where the key was ON DELETE SET NULL it becomes RESTRICT: SET NULL would also
-- null the organization column. Personas and articles are soft-deleted
-- (`isDeleted`) and no code path hard-deletes them.
--
-- Added NOT VALID: enforced for every new write at once, without scanning the
-- live tables under a strong lock. A later migration validates existing rows.
--
-- DEFERRABLE INITIALLY IMMEDIATE, like the other organization-scoped keys
-- (20261011120000_defer_org_scoped_foreign_keys): a brand relocation moves
-- related rows in one transaction and checks at commit.

ALTER TABLE "ingredients" DROP CONSTRAINT IF EXISTS "ingredients_personaId_fkey";
ALTER TABLE "ingredients"
  ADD CONSTRAINT "ingredients_personaId_organizationId_fkey"
    FOREIGN KEY ("personaId", "organizationId")
    REFERENCES "personas" ("id", "organizationId")
    ON DELETE RESTRICT ON UPDATE CASCADE
    DEFERRABLE INITIALLY IMMEDIATE
    NOT VALID;

ALTER TABLE "prompts" DROP CONSTRAINT IF EXISTS "prompts_articleId_fkey";
ALTER TABLE "prompts"
  ADD CONSTRAINT "prompts_articleId_organizationId_fkey"
    FOREIGN KEY ("articleId", "organizationId")
    REFERENCES "articles" ("id", "organizationId")
    ON DELETE RESTRICT ON UPDATE CASCADE
    DEFERRABLE INITIALLY IMMEDIATE
    NOT VALID;

ALTER TABLE "posts" DROP CONSTRAINT IF EXISTS "posts_entityArticleId_fkey";
ALTER TABLE "posts"
  ADD CONSTRAINT "posts_entityArticleId_organizationId_fkey"
    FOREIGN KEY ("entityArticleId", "organizationId")
    REFERENCES "articles" ("id", "organizationId")
    ON DELETE RESTRICT ON UPDATE CASCADE
    DEFERRABLE INITIALLY IMMEDIATE
    NOT VALID;

ALTER TABLE "posts" DROP CONSTRAINT IF EXISTS "posts_personaId_fkey";
ALTER TABLE "posts"
  ADD CONSTRAINT "posts_personaId_organizationId_fkey"
    FOREIGN KEY ("personaId", "organizationId")
    REFERENCES "personas" ("id", "organizationId")
    ON DELETE RESTRICT ON UPDATE CASCADE
    DEFERRABLE INITIALLY IMMEDIATE
    NOT VALID;

ALTER TABLE "article_unlocks" DROP CONSTRAINT IF EXISTS "article_unlocks_articleId_fkey";
ALTER TABLE "article_unlocks"
  ADD CONSTRAINT "article_unlocks_articleId_organizationId_fkey"
    FOREIGN KEY ("articleId", "organizationId")
    REFERENCES "articles" ("id", "organizationId")
    ON DELETE RESTRICT ON UPDATE CASCADE
    DEFERRABLE INITIALLY IMMEDIATE
    NOT VALID;

ALTER TABLE "article_analytics" DROP CONSTRAINT IF EXISTS "article_analytics_articleId_fkey";
ALTER TABLE "article_analytics"
  ADD CONSTRAINT "article_analytics_articleId_organizationId_fkey"
    FOREIGN KEY ("articleId", "organizationId")
    REFERENCES "articles" ("id", "organizationId")
    ON DELETE RESTRICT ON UPDATE CASCADE
    DEFERRABLE INITIALLY IMMEDIATE
    NOT VALID;

ALTER TABLE "trainings" DROP CONSTRAINT IF EXISTS "trainings_personaId_fkey";
ALTER TABLE "trainings"
  ADD CONSTRAINT "trainings_personaId_organizationId_fkey"
    FOREIGN KEY ("personaId", "organizationId")
    REFERENCES "personas" ("id", "organizationId")
    ON DELETE RESTRICT ON UPDATE CASCADE
    DEFERRABLE INITIALLY IMMEDIATE
    NOT VALID;

ALTER TABLE "persona_references" DROP CONSTRAINT IF EXISTS "persona_references_personaId_fkey";
ALTER TABLE "persona_references"
  ADD CONSTRAINT "persona_references_personaId_organizationId_fkey"
    FOREIGN KEY ("personaId", "organizationId")
    REFERENCES "personas" ("id", "organizationId")
    ON DELETE CASCADE ON UPDATE CASCADE
    DEFERRABLE INITIALLY IMMEDIATE
    NOT VALID;
