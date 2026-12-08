-- Canonical structured asset prompt record on prompts (#12590): stores the
-- asset type, human/eval-only intent (never sent to media models), and full
-- canonical structured slots + slot provenance JSON alongside the 12 typed
-- visual columns kept in sync for learning slot comparisons (#8168).
ALTER TABLE "prompts"
  ADD COLUMN "assetType" TEXT,
  ADD COLUMN "intent" TEXT,
  ADD COLUMN "structuredSlots" JSONB;
