-- Opt-in remote control of a member's computer (#14336).
--
-- `agent_devices` gets the switch, off for every existing computer, and the
-- hash of its short-lived credential. `agent_device_commands` holds the
-- messages the owner sends to that computer from another client.

ALTER TABLE "agent_devices"
  ADD COLUMN "remoteControlAt" TIMESTAMP(3),
  ADD COLUMN "credentialHash" TEXT,
  ADD COLUMN "credentialExpiresAt" TIMESTAMP(3);

CREATE TABLE "agent_device_commands" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "threadId" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "deviceId" TEXT NOT NULL,
  "turnId" TEXT NOT NULL,
  "message" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'waiting',
  "refusal" TEXT,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "agent_device_commands_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "agent_device_commands_thread_turn_key"
  ON "agent_device_commands"("threadId", "turnId");
CREATE INDEX "agent_device_commands_deviceId_status_idx"
  ON "agent_device_commands"("deviceId", "status");

ALTER TABLE "agent_device_commands" ADD CONSTRAINT "agent_device_commands_threadId_organizationId_fkey"
  FOREIGN KEY ("threadId", "organizationId") REFERENCES "agent_threads"("id", "organizationId") ON DELETE CASCADE ON UPDATE CASCADE
  DEFERRABLE INITIALLY IMMEDIATE;
