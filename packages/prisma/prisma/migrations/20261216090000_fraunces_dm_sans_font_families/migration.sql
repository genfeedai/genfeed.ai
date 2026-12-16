-- Fraunces and DM Sans for brand captions, cover titles and thumbnails. Same
-- pattern as 20261019090000_google_font_families: the files service ships the
-- static TTFs (apps/server/files/public/assets/fonts/). Additive only.
ALTER TYPE "FontFamily" ADD VALUE IF NOT EXISTS 'FRAUNCES';
ALTER TYPE "FontFamily" ADD VALUE IF NOT EXISTS 'DM_SANS';
ALTER TYPE "FontFamily" ADD VALUE IF NOT EXISTS 'DM_SANS_BOLD';
