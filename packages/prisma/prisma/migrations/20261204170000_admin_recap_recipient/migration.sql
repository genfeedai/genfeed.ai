-- Where the weekly platform recap email is sent. Expand only: one nullable
-- column, nothing existing changes. NULL means the recap is not sent.

ALTER TABLE "platform_settings" ADD COLUMN "adminRecapRecipientEmail" TEXT;
