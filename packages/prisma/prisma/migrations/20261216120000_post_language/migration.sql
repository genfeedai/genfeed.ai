-- Language of a translated post (ISO 639-1).
--
-- Nullable: no value means the post was not translated.
ALTER TABLE "posts" ADD COLUMN "language" TEXT;
