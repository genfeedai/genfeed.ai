-- Permission requests of a local agent, answered from another client (#14336).
--
-- Additive: nothing is written here until a computer has remote control on.

CREATE TABLE "agent_permission_requests" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "threadId" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "deviceId" TEXT NOT NULL,
  "turnId" TEXT NOT NULL,
  "requestId" TEXT NOT NULL,
  "kind" TEXT NOT NULL,
  "title" TEXT NOT NULL,
  "command" TEXT,
  "isAllowableRemotely" BOOLEAN NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'open',
  "decision" TEXT,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "agent_permission_requests_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "agent_permission_requests_device_request_key"
  ON "agent_permission_requests"("deviceId", "requestId");
CREATE INDEX "agent_permission_requests_deviceId_status_idx"
  ON "agent_permission_requests"("deviceId", "status");
CREATE INDEX "agent_permission_requests_threadId_status_idx"
  ON "agent_permission_requests"("threadId", "status");

ALTER TABLE "agent_permission_requests" ADD CONSTRAINT "agent_permission_requests_threadId_organizationId_fkey"
  FOREIGN KEY ("threadId", "organizationId") REFERENCES "agent_threads"("id", "organizationId") ON DELETE CASCADE ON UPDATE CASCADE
  DEFERRABLE INITIALLY IMMEDIATE;
