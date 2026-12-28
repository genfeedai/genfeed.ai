-- Telegram notifications are on by default, and on for every existing
-- organization.
--
-- Nothing has read this switch until now: trend summaries and agent reports go
-- to Telegram whatever it says. The column was created with DEFAULT false, so
-- a stored false was almost never chosen. Every row starts on, so no team loses
-- its alerts when the switch begins to work.
--
-- The old release ignores the column, so this is safe while it still serves.
-- Idempotent: a row already on no longer matches.
ALTER TABLE "organization_settings"
  ALTER COLUMN "isNotificationsTelegramEnabled" SET DEFAULT true;

UPDATE "organization_settings"
  SET "isNotificationsTelegramEnabled" = true
  WHERE "isNotificationsTelegramEnabled" = false;
