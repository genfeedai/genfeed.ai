-- #13577. Link tracking: the organization default, the per-post override (null
-- follows the organization) and the cached preview card of each short link.
ALTER TABLE "organization_settings"
  ADD COLUMN "isLinkTrackingEnabled" BOOLEAN NOT NULL DEFAULT true;

ALTER TABLE "posts"
  ADD COLUMN "isLinkTrackingEnabled" BOOLEAN;

ALTER TABLE "tracked_links"
  ADD COLUMN "card" JSONB;
