ALTER TABLE "organization_settings"
  ADD COLUMN "defaultCopywritingModel" TEXT,
  ADD COLUMN "defaultRewritingModel" TEXT;

ALTER TABLE "brands"
  ADD COLUMN "defaultCopywritingModel" TEXT,
  ADD COLUMN "defaultRewritingModel" TEXT;

-- Posts and articles were written on the saved text model. Copy it, so they
-- stay on that model now that copywriting has a default of its own.
UPDATE "organization_settings"
SET "defaultCopywritingModel" = "defaultModel"
WHERE COALESCE("defaultModel", '') <> '';

UPDATE "brands"
SET "defaultCopywritingModel" = "agentConfig" ->> 'defaultModel'
WHERE COALESCE("agentConfig" ->> 'defaultModel', '') <> '';
