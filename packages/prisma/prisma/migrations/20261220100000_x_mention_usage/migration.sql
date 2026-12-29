-- Expand only: nullable columns and one new, empty table (#13965).
ALTER TABLE "platform_settings" ADD COLUMN IF NOT EXISTS "xMentionOrganizationId" TEXT;
ALTER TABLE "platform_settings" ADD COLUMN IF NOT EXISTS "xMentionCredentialId" TEXT;

CREATE TABLE IF NOT EXISTS "x_mention_usage" (
  "id" TEXT NOT NULL,
  "monthStart" TIMESTAMP(3) NOT NULL,
  "deliveredMentions" INTEGER NOT NULL DEFAULT 0,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "x_mention_usage_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "x_mention_usage_deliveredMentions_check" CHECK ("deliveredMentions" >= 0)
);

CREATE UNIQUE INDEX IF NOT EXISTS "x_mention_usage_monthStart_key"
  ON "x_mention_usage" ("monthStart");
