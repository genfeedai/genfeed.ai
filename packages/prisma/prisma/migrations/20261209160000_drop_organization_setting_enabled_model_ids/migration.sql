-- Organizations store only the models they changed (#12318).
-- `disabledModelKeys` and `enabledModelKeys` replaced the full copy in
-- 20261205100000_org_model_overrides, which backfilled them; the schema
-- removal shipped in v0.3.15. Nothing reads or writes this column now.
-- genfeed-contract-after: v0.3.15
ALTER TABLE "organization_settings" DROP COLUMN "enabledModelIds";
