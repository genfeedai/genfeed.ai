-- Image requests share the video claim ledger. Existing rows are video claims.
-- The table keeps its name so API tasks still running during a rollout keep working.
ALTER TABLE "video_generation_dispatches" ADD COLUMN "category" TEXT NOT NULL DEFAULT 'VIDEO';
ALTER TABLE "video_generation_dispatches" ADD CONSTRAINT "video_generation_dispatches_category_check" CHECK ("category" IN ('VIDEO', 'IMAGE'));
CREATE UNIQUE INDEX "media_generation_dispatches_category_source_key" ON "video_generation_dispatches"("organizationId", "category", "sourceActionId");
DROP INDEX "video_generation_dispatches_source_key";
