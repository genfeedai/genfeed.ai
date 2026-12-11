-- Rows written before this migration stay 'untracked': their provider POST was
-- never recorded, so only the unbound-claim rule may release them.
ALTER TABLE "video_generation_dispatches" ADD COLUMN "submission" TEXT NOT NULL DEFAULT 'untracked';
ALTER TABLE "video_generation_dispatches" ADD CONSTRAINT "video_generation_dispatches_submission_check" CHECK ("submission" IN ('untracked', 'pending', 'started'));
-- Every dispatch query goes through the unique (organizationId, sourceActionId) index.
DROP INDEX "video_generation_dispatches_organizationId_ingredientId_idx";
