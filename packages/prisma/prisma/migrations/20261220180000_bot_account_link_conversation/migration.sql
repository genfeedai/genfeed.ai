-- A linked chat remembers the conversation it continues and the brand picked in
-- it (issue #8198). Nullable columns with no default: metadata only.
ALTER TABLE "bot_account_links" ADD COLUMN "activeThreadId" TEXT;
ALTER TABLE "bot_account_links" ADD COLUMN "activeBrandId" TEXT;
