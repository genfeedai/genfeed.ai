CREATE TABLE "notification_devices" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "platform" TEXT NOT NULL,
  "token" TEXT NOT NULL,
  "lastSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "isDeleted" BOOLEAN NOT NULL DEFAULT false,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "notification_devices_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "notification_devices_platform_check" CHECK ("platform" IN ('ios', 'android'))
);

CREATE UNIQUE INDEX "notification_devices_org_user_token_key"
ON "notification_devices"("organizationId", "userId", "token");
CREATE INDEX "notification_devices_org_user_deleted_idx"
ON "notification_devices"("organizationId", "userId", "isDeleted");
CREATE INDEX "notification_devices_token_deleted_idx"
ON "notification_devices"("token", "isDeleted");

ALTER TABLE "notification_devices"
ADD CONSTRAINT "notification_devices_userId_fkey"
FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "notification_devices"
ADD CONSTRAINT "notification_devices_organizationId_fkey"
FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
