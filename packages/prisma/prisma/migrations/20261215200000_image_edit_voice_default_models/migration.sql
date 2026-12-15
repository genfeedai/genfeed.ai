ALTER TABLE "organization_settings"
  ADD COLUMN "defaultImageEditModel" TEXT,
  ADD COLUMN "defaultVoiceModel" TEXT;

ALTER TABLE "brands"
  ADD COLUMN "defaultImageEditModel" TEXT,
  ADD COLUMN "defaultVoiceModel" TEXT;
