-- Counts the sign-in links sent to the address typed at checkout, so a
-- mistyped address stops receiving them.
ALTER TABLE "agent_signups"
  ADD COLUMN "claimLinkCount" INTEGER NOT NULL DEFAULT 0;
