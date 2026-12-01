-- The last 4 characters of an API key, so a person can tell keys apart in the
-- list. Expand only: one nullable column, nothing existing changes. The key is
-- stored hashed and cannot be read back, so a key made before this column keeps
-- NULL until it is rotated.

ALTER TABLE "api_keys" ADD COLUMN "keyLastFour" TEXT;
