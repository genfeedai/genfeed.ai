BEGIN;
SET LOCAL lock_timeout = '5s';

-- Voice requests share the claim ledger of videos and images, so one action id
-- makes one voice. The rule only gets wider: every existing row already meets
-- it, and API tasks still running during a rollout keep working.
ALTER TABLE "video_generation_dispatches"
  DROP CONSTRAINT "video_generation_dispatches_category_check",
  ADD CONSTRAINT "video_generation_dispatches_category_check"
    CHECK ("category" IN ('VIDEO', 'IMAGE', 'VOICE'));

COMMIT;
