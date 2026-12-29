-- A like or reply from the following feed can answer a comment (#13112): replies
-- are comments, so they have no row in "source_posts" for the receipt to name.
-- Exactly one of "postId" and "messageId" is set.
BEGIN;
-- A waiting ALTER TABLE blocks every later query on the table: give up instead.
SET LOCAL lock_timeout = '5s';
ALTER TABLE "source_post_native_actions"
  ADD COLUMN IF NOT EXISTS "messageId" TEXT,
  ALTER COLUMN "postId" DROP NOT NULL,
  DROP CONSTRAINT IF EXISTS "source_post_native_actions_message_scope_fkey",
  DROP CONSTRAINT IF EXISTS "source_post_native_actions_one_target_check";
ALTER TABLE "source_post_native_actions"
  ADD CONSTRAINT "source_post_native_actions_message_scope_fkey"
    FOREIGN KEY ("messageId", "organizationId") REFERENCES "social_messages"("id", "organizationId")
    ON DELETE RESTRICT ON UPDATE CASCADE DEFERRABLE INITIALLY IMMEDIATE,
  ADD CONSTRAINT "source_post_native_actions_one_target_check"
    CHECK (num_nonnulls("postId", "messageId") = 1);
CREATE INDEX IF NOT EXISTS "source_post_native_actions_message_idx"
  ON "source_post_native_actions"("messageId", "organizationId");
COMMIT;
