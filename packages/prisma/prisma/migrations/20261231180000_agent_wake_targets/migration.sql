CREATE TABLE "agent_wake_targets" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "host" TEXT NOT NULL,
  "urlEncrypted" TEXT NOT NULL,
  "keyEncrypted" TEXT NOT NULL,
  "lastDeliveredAt" TIMESTAMP(3),
  "lastError" TEXT,
  "isDeleted" BOOLEAN NOT NULL DEFAULT false,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "agent_wake_targets_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "agent_wake_targets_org_user_key"
ON "agent_wake_targets"("organizationId", "userId");
CREATE INDEX "agent_wake_targets_user_idx"
ON "agent_wake_targets"("userId");

ALTER TABLE "agent_wake_targets"
ADD CONSTRAINT "agent_wake_targets_userId_fkey"
FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "agent_wake_targets"
ADD CONSTRAINT "agent_wake_targets_organizationId_fkey"
FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
