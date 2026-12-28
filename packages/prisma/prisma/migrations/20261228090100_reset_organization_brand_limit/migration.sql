-- Every organization follows its plan's own brand limit (0).
--
-- The column once held a number of free brands, with DEFAULT 5. Nothing reads
-- it today, and the default is already 0. Old numbers are cleared so that none
-- of them turns into a limit when a number above 0 starts to mean an exception
-- set by Genfeed staff.
--
-- The old release ignores the column, so this is safe while it still serves.
-- A busy table stops the migration after five seconds instead of blocking
-- writes. Safe to run again: a row already at 0 no longer matches.
BEGIN;
SET LOCAL lock_timeout = '5s';

UPDATE "organization_settings"
  SET "brandsLimit" = 0
  WHERE "brandsLimit" <> 0;

COMMIT;
