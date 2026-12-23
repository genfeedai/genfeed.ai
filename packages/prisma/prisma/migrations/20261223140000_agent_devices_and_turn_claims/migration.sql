-- One conversation, one place it runs (#14336).
--
-- `agent_devices` registers a computer a member runs local agents on.
-- `agent_threads.executionDeviceId` names the computer a thread runs on; null
-- means the cloud, which is what every existing thread gets.
-- `agent_turn_claims` holds the one turn a thread may be running.

CREATE TABLE "agent_devices" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "installKey" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "lastSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "isDeleted" BOOLEAN NOT NULL DEFAULT false,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "agent_devices_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "agent_devices_org_user_install_key"
  ON "agent_devices"("organizationId", "userId", "installKey");
CREATE UNIQUE INDEX "agent_devices_id_organizationId_key"
  ON "agent_devices"("id", "organizationId");

ALTER TABLE "agent_devices" ADD CONSTRAINT "agent_devices_organizationId_fkey"
  FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "agent_devices" ADD CONSTRAINT "agent_devices_userId_fkey"
  FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "agent_turn_claims" (
  "threadId" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "turnId" TEXT,
  "deviceId" TEXT,
  "fence" INTEGER NOT NULL DEFAULT 0,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "agent_turn_claims_pkey" PRIMARY KEY ("threadId")
);

CREATE UNIQUE INDEX "agent_turn_claims_thread_org_key"
  ON "agent_turn_claims"("threadId", "organizationId");

ALTER TABLE "agent_turn_claims" ADD CONSTRAINT "agent_turn_claims_threadId_organizationId_fkey"
  FOREIGN KEY ("threadId", "organizationId") REFERENCES "agent_threads"("id", "organizationId") ON DELETE CASCADE ON UPDATE CASCADE
  DEFERRABLE INITIALLY IMMEDIATE;

ALTER TABLE "agent_threads" ADD COLUMN "executionDeviceId" TEXT;

-- A thread can only run on a computer of its own organization. NOT VALID avoids
-- scanning the table: every stored value is null here and every later write is
-- checked. A later release may validate it.
ALTER TABLE "agent_threads" ADD CONSTRAINT "agent_threads_executionDeviceId_organizationId_fkey"
  FOREIGN KEY ("executionDeviceId", "organizationId") REFERENCES "agent_devices"("id", "organizationId")
  ON DELETE NO ACTION ON UPDATE NO ACTION NOT VALID;
