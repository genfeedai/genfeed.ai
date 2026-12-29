-- The payment link of an agent's workspace, and when it was paid.
ALTER TABLE "agent_signups"
  ADD COLUMN "checkoutSessionId" TEXT,
  ADD COLUMN "paidAt" TIMESTAMP(3);
