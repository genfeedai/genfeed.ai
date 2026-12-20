-- The person who paid claims the workspace by proving they control the inbox
-- typed at checkout; the agent then collects a new key once.
ALTER TABLE "agent_signups"
  ADD COLUMN "payerEmail" TEXT,
  ADD COLUMN "claimRequestedAt" TIMESTAMP(3),
  ADD COLUMN "claimedAt" TIMESTAMP(3),
  ADD COLUMN "claimedByUserId" TEXT,
  ADD COLUMN "exchangedAt" TIMESTAMP(3);

CREATE UNIQUE INDEX "agent_signups_checkoutSessionId_key" ON "agent_signups"("checkoutSessionId");
