-- Generation sells at 1.5x provider cost instead of 3.33x (a 33% margin on the
-- sell price instead of 70%). The subscription carries the profit, so usage only
-- earns a third.
--
-- Only a row still holding the old 3.33 default moves: an operator who chose
-- another multiplier in /admin keeps it. Plan credit grants and the Stripe
-- price metadata change in the same release (TIER_INCLUDED_MONTHLY_CREDITS).

-- AlterTable
ALTER TABLE "platform_settings"
  ALTER COLUMN "marginMultiplierGeneration" SET DEFAULT 1.5;

UPDATE "platform_settings"
SET "marginMultiplierGeneration" = 1.5
WHERE "marginMultiplierGeneration" = 3.33;
