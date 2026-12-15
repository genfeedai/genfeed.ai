-- A listed outlier shows its cover, its creator's picture and every count the
-- platform reported (#13295). Expand only: nullable links and numbers, filled
-- by the next weekly read. No file is stored.
ALTER TABLE "outlier_creators" ADD COLUMN "avatarUrl" TEXT;

ALTER TABLE "outlier_posts"
  ADD COLUMN "coverUrl" TEXT,
  ADD COLUMN "saves" DOUBLE PRECISION,
  ADD COLUMN "shares" DOUBLE PRECISION;
