-- One link table for every chat app (issue #8198). Nothing has read or written
-- this table yet, so it is empty and each statement is immediate.
--
-- A link now names the chat identity and the workspace its owner chose, with no
-- bot installation behind it: Genfeed's own Telegram bot or X account serves
-- every workspace. The columns the app no longer uses stay, unrequired, until a
-- later contract migration drops them.
ALTER TABLE "bot_account_links" DROP CONSTRAINT "bot_account_links_shape_check";
ALTER TABLE "bot_account_links" DROP CONSTRAINT "bot_account_links_installation_identity_key";
ALTER TABLE "bot_account_links" ALTER COLUMN "integrationId" DROP NOT NULL;
ALTER TABLE "bot_account_links"
  ALTER COLUMN "platform" TYPE "CredentialPlatform" USING ("platform"::text::"CredentialPlatform");
ALTER TABLE "bot_account_links" ADD COLUMN "remoteLabel" TEXT;
ALTER TABLE "bot_account_links" ADD CONSTRAINT "bot_account_links_shape_check"
  CHECK ("revision" > 0 AND length("remoteUserId") > 0);

-- A chat identity acts for exactly one account at a time.
CREATE UNIQUE INDEX "bot_account_links_live_identity_key"
  ON "bot_account_links" ("platform", "remoteUserId")
  WHERE "isDeleted" = false AND "revokedAt" IS NULL;
