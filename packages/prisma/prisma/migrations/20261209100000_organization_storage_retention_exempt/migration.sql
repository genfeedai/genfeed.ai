-- Platform-admin-only exemption from the video retention sweep: an exempt
-- organization's generated files are never expired, whatever its plan. Off for
-- everyone; a platform admin turns it on per organization.
ALTER TABLE "organization_settings"
  ADD COLUMN "isStorageRetentionExempt" BOOLEAN NOT NULL DEFAULT false;
