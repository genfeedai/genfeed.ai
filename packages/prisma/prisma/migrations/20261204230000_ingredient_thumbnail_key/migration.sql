-- Upload-time 640px WebP thumbnail storage key for image ingredients.
-- Expand only: one nullable column, nothing existing changes. Rows created
-- before this column keep NULL and fall back to the full-resolution s3Key.

ALTER TABLE "ingredients" ADD COLUMN "thumbnailKey" TEXT;
