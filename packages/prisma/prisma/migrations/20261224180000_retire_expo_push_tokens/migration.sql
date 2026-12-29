-- Push goes straight to Apple (#6313), which cannot deliver to an Expo token.
-- The app registers its Apple token the next time it opens.
UPDATE "notification_devices"
SET "isDeleted" = true, "updatedAt" = CURRENT_TIMESTAMP
WHERE "isDeleted" = false AND "token" LIKE 'Expo%PushToken[%';
