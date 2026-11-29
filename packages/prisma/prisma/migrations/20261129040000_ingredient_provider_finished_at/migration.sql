-- When the provider's result reached us, before our upload and post-processing
-- (#11704). Nullable and unfilled for earlier rows: no backfill, an invented
-- time would corrupt the stage report. Expand only.
ALTER TABLE "ingredients" ADD COLUMN IF NOT EXISTS "generationProviderFinishedAt" TIMESTAMP(3);
