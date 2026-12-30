-- The one format a film is drawn and filmed in. The other one is an add-on.
-- Films paid before this were sold with both, so they already own it.
-- Expand only: one column with a constant default, so the table is not rewritten.
BEGIN;
-- A waiting ALTER TABLE blocks every later query on the table: give up instead.
SET LOCAL lock_timeout = '5s';
ALTER TABLE "event_films"
  ADD COLUMN IF NOT EXISTS "format" TEXT NOT NULL DEFAULT 'portrait';
UPDATE "event_films" AS film
SET "addons" = array_append(film."addons", 'format')
FROM "event_orders" AS paid
WHERE paid."id" = film."orderId"
  AND paid."paidAt" IS NOT NULL
  AND NOT ('format' = ANY (film."addons"));
COMMIT;
