-- Tables and columns that no code reads since v0.3.44. The guards stop the
-- migration if a table holds rows.
-- genfeed-contract-after: v0.3.44
ALTER TABLE "organization_settings"
  DROP COLUMN "isWhitelabelEnabled",
  DROP COLUMN "isVerifyScriptEnabled",
  DROP COLUMN "isVerifyIngredientEnabled",
  DROP COLUMN "isVerifyVideoEnabled";
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM "desktop_threads") THEN
    RAISE EXCEPTION 'Refusing to drop "desktop_threads": it still holds rows';
  END IF;
END $$;
DROP TABLE "desktop_messages";
DROP TABLE "desktop_threads";
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM "agent_workflows") THEN
    RAISE EXCEPTION 'Refusing to drop "agent_workflows": it still holds rows';
  END IF;
  IF EXISTS (SELECT 1 FROM "engagement_rules") THEN
    RAISE EXCEPTION 'Refusing to drop "engagement_rules": it still holds rows';
  END IF;
END $$;
DROP TABLE "agent_workflows";
DROP TABLE "engagement_rules";
DROP TYPE "engagement_metric";
DROP TYPE "engagement_rule_action";
DROP TYPE "engagement_rule_mode";
DROP TYPE "engagement_rule_state";
ALTER TABLE "agent_threads"
  DROP COLUMN "isLegacyBrandFallbackEligible",
  DROP COLUMN "legacyBrandFallbackCount",
  DROP COLUMN "legacyBrandFallbackLastUsedAt",
  DROP COLUMN "legacyBrandFallbackLastSource",
  DROP COLUMN "legacyBrandFallbackLastBrandId";
ALTER TABLE "agent_messages"
  DROP COLUMN "isLegacyArtifactReferenceEligible",
  DROP COLUMN "artifactReferenceEligibleReadCount",
  DROP COLUMN "legacyArtifactReferenceReadCount",
  DROP COLUMN "legacyArtifactReferenceLastUsedAt",
  DROP COLUMN "legacyArtifactReferenceLastSource";
ALTER TABLE "turbo_runs" DROP COLUMN "items";
ALTER TABLE "workflow_executions" DROP COLUMN "cancelRequestedAt";
