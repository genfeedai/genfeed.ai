-- Per-organization opt-in that saves a detected own-account breakout as draft posts for
-- the brand's other connected channels (#13088). Off by default: an organization owner or
-- admin turns it on. The drafts are deterministic and never scheduled or published.
ALTER TABLE "organization_settings"
  ADD COLUMN "isBreakoutRepurposeDraftsEnabled" BOOLEAN NOT NULL DEFAULT false;
