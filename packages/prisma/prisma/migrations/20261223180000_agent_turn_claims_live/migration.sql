-- Live view and Stop for a turn that runs on a member's computer (#14336).
--
-- `liveText` is the reply so far, so a client that opens the thread mid-turn
-- shows it from the start. It is emptied when the turn ends.

ALTER TABLE "agent_turn_claims"
  ADD COLUMN "stopRequestedAt" TIMESTAMP(3),
  ADD COLUMN "liveSequence" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "liveText" TEXT NOT NULL DEFAULT '';
