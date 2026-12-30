-- A platform's profile picture link dies within days, so Genfeed keeps a copy
-- and this column names the stored file, which a removal request deletes.
-- Expand only: one nullable column, filled by the next weekly read.
ALTER TABLE "outlier_creators" ADD COLUMN IF NOT EXISTS "avatarStorageKey" TEXT;
