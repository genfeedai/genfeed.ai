-- A user can ask for their account to be deleted. The date is the request;
-- nothing is deleted by it.
--
-- The old release ignores the column, so this is safe while it still serves.
-- Adding a nullable column rewrites no rows. A busy table stops the migration
-- after five seconds instead of blocking writes. Safe to run again.
BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "deletionRequestedAt" TIMESTAMP(3);

COMMIT;

-- Event lists are stored per destination, so a new event reaches nobody until
-- it is added. Whoever already gets signup alerts, which carry the same user
-- id and email, also gets deletion requests.
BEGIN;
SET LOCAL lock_timeout = '5s';

UPDATE "system_notification_settings"
  SET "eventTypes" = array_append("eventTypes", 'user.deletion_requested')
  WHERE 'user.created' = ANY("eventTypes")
    AND NOT ('user.deletion_requested' = ANY("eventTypes"));

UPDATE "system_notification_destinations"
  SET "eventTypes" = array_append("eventTypes", 'user.deletion_requested')
  WHERE 'user.created' = ANY("eventTypes")
    AND NOT ('user.deletion_requested' = ANY("eventTypes"));

COMMIT;
