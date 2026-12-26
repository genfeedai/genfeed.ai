-- Comments epic, stage 3 (#13109): additive columns only, no reader or writer uses
-- them yet. Every column is nullable or has a constant default, so no table is
-- rewritten. Keys and indexes follow in their own migrations.

-- Give up after 5 seconds instead of queueing: a waiting ALTER TABLE blocks every
-- later query on that table. Nothing is half applied when it gives up.
SET LOCAL lock_timeout = '5s';

CREATE TYPE "SocialMessageOrigin" AS ENUM (
  'INBOX', 'WORKFLOW', 'REPLY_BOT', 'EXTENSION', 'SYNC', 'NATIVE', 'MIGRATION'
);
CREATE TYPE "SourcePostKind" AS ENUM ('POST', 'REPLY', 'QUOTE', 'THREAD_SEGMENT');

ALTER TABLE "social_conversations"
  ADD COLUMN IF NOT EXISTS "sourcePostId" TEXT,
  ADD COLUMN IF NOT EXISTS "isInboxVisible" BOOLEAN NOT NULL DEFAULT true;

ALTER TABLE "social_messages"
  ADD COLUMN IF NOT EXISTS "sourcePostId" TEXT,
  ADD COLUMN IF NOT EXISTS "parentMessageId" TEXT,
  ADD COLUMN IF NOT EXISTS "origin" "SocialMessageOrigin",
  ADD COLUMN IF NOT EXISTS "isInboxVisible" BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS "publishedAt" TIMESTAMP(3);

ALTER TABLE "source_posts"
  ADD COLUMN IF NOT EXISTS "kind" "SourcePostKind",
  ADD COLUMN IF NOT EXISTS "inReplyToExternalId" TEXT,
  ADD COLUMN IF NOT EXISTS "quotedExternalId" TEXT;

ALTER TABLE "bot_activities"
  ADD COLUMN IF NOT EXISTS "socialMessageId" TEXT;
