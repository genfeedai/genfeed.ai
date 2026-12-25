-- Only the Desktop code exchange pairs a login with its own API key.
ALTER TABLE "sessions" ADD COLUMN "desktopApiKeyId" TEXT;
