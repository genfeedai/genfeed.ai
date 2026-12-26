-- Links between comments, source posts and bot activity, each inside one
-- organization, and the per-comment metrics table (#13109).
--
-- Added NOT VALID: every stored value is null, new writes are checked at once and
-- the live tables are not scanned. A later release may validate them.
--
-- DEFERRABLE INITIALLY IMMEDIATE, like the other organization-scoped keys: a brand
-- relocation moves related rows in one transaction and checks at commit.

-- Give up after 5 seconds instead of queueing: a waiting ALTER TABLE blocks every
-- later query on that table. Nothing is half applied when it gives up.
SET LOCAL lock_timeout = '5s';

ALTER TABLE "social_conversations"
  ADD CONSTRAINT "social_conversations_source_post_org_fkey"
    FOREIGN KEY ("sourcePostId", "organizationId")
    REFERENCES "source_posts" ("id", "organizationId")
    ON DELETE RESTRICT ON UPDATE CASCADE
    DEFERRABLE INITIALLY IMMEDIATE
    NOT VALID;

ALTER TABLE "social_messages"
  ADD CONSTRAINT "social_messages_source_post_org_fkey"
    FOREIGN KEY ("sourcePostId", "organizationId")
    REFERENCES "source_posts" ("id", "organizationId")
    ON DELETE RESTRICT ON UPDATE CASCADE
    DEFERRABLE INITIALLY IMMEDIATE
    NOT VALID;

ALTER TABLE "social_messages"
  ADD CONSTRAINT "social_messages_parent_org_fkey"
    FOREIGN KEY ("parentMessageId", "organizationId")
    REFERENCES "social_messages" ("id", "organizationId")
    ON DELETE RESTRICT ON UPDATE CASCADE
    DEFERRABLE INITIALLY IMMEDIATE
    NOT VALID;

ALTER TABLE "bot_activities"
  ADD CONSTRAINT "bot_activities_social_message_org_fkey"
    FOREIGN KEY ("socialMessageId", "organizationId")
    REFERENCES "social_messages" ("id", "organizationId")
    ON DELETE RESTRICT ON UPDATE CASCADE
    DEFERRABLE INITIALLY IMMEDIATE
    NOT VALID;

-- One engagement snapshot per comment, per day. The columns mirror "post_analytics".
CREATE TABLE "social_message_analytics" (
  "id" TEXT NOT NULL,
  "socialMessageId" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "brandId" TEXT NOT NULL,
  "credentialId" TEXT,
  "platform" TEXT NOT NULL,
  "date" TIMESTAMP(3) NOT NULL,
  "totalViews" INTEGER NOT NULL DEFAULT 0,
  "totalLikes" INTEGER NOT NULL DEFAULT 0,
  "totalComments" INTEGER NOT NULL DEFAULT 0,
  "totalShares" INTEGER NOT NULL DEFAULT 0,
  "totalSaves" INTEGER NOT NULL DEFAULT 0,
  "totalViewsIncrement" INTEGER NOT NULL DEFAULT 0,
  "totalLikesIncrement" INTEGER NOT NULL DEFAULT 0,
  "totalCommentsIncrement" INTEGER NOT NULL DEFAULT 0,
  "totalSharesIncrement" INTEGER NOT NULL DEFAULT 0,
  "totalSavesIncrement" INTEGER NOT NULL DEFAULT 0,
  "impressions" INTEGER,
  "reach" INTEGER,
  "clicks" INTEGER,
  "videoViews" INTEGER,
  "engagementRate" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "metricAvailability" JSONB NOT NULL DEFAULT '{}',
  "isDeleted" BOOLEAN NOT NULL DEFAULT false,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "social_message_analytics_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "social_message_analytics_message_date_key"
  ON "social_message_analytics" ("socialMessageId", "date");
CREATE INDEX "social_message_analytics_brand_date_idx"
  ON "social_message_analytics" ("organizationId", "brandId", "platform", "isDeleted", "date" DESC);
CREATE INDEX "social_message_analytics_credential_date_idx"
  ON "social_message_analytics" ("credentialId", "date" DESC);

ALTER TABLE "social_message_analytics"
  ADD CONSTRAINT "social_message_analytics_organizationId_fkey"
    FOREIGN KEY ("organizationId") REFERENCES "organizations" ("id")
    ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "social_message_analytics"
  ADD CONSTRAINT "social_message_analytics_message_org_fkey"
    FOREIGN KEY ("socialMessageId", "organizationId")
    REFERENCES "social_messages" ("id", "organizationId")
    ON DELETE RESTRICT ON UPDATE CASCADE
    DEFERRABLE INITIALLY IMMEDIATE;

ALTER TABLE "social_message_analytics"
  ADD CONSTRAINT "social_message_analytics_brand_org_fkey"
    FOREIGN KEY ("brandId", "organizationId")
    REFERENCES "brands" ("id", "organizationId")
    ON DELETE RESTRICT ON UPDATE CASCADE
    DEFERRABLE INITIALLY IMMEDIATE;

ALTER TABLE "social_message_analytics"
  ADD CONSTRAINT "social_message_analytics_credential_org_fkey"
    FOREIGN KEY ("credentialId", "organizationId")
    REFERENCES "credentials" ("id", "organizationId")
    ON DELETE RESTRICT ON UPDATE CASCADE
    DEFERRABLE INITIALLY IMMEDIATE;
