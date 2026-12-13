-- Record where each workflow version was saved from, so a workflow's YouTube
-- comment replies send only from a version a member saved in the app.
ALTER TABLE "workflow_versions" ADD COLUMN "createdOrigin" TEXT;
