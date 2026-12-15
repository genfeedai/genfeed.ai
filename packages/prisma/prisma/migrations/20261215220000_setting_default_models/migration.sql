-- Per-user default model for each content task.
--
-- Nullable: no value means the brand's default, then the organization's.
ALTER TABLE "settings"
  ADD COLUMN "defaultImageModel" TEXT,
  ADD COLUMN "defaultImageEditModel" TEXT,
  ADD COLUMN "defaultVideoModel" TEXT,
  ADD COLUMN "defaultImageToVideoModel" TEXT,
  ADD COLUMN "defaultMusicModel" TEXT,
  ADD COLUMN "defaultVoiceModel" TEXT,
  ADD COLUMN "defaultCopywritingModel" TEXT,
  ADD COLUMN "defaultRewritingModel" TEXT;
