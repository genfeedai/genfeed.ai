-- Tables and columns that no code reads since v0.3.44 (#15238). The guard stops
-- the migration if a table holds rows.
-- genfeed-contract-after: v0.3.44
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM "ad_optimization_audit_logs")
    OR EXISTS (SELECT 1 FROM "ad_optimization_configs")
    OR EXISTS (SELECT 1 FROM "ad_optimization_recommendations")
    OR EXISTS (SELECT 1 FROM "workflow_execution_read_scopes")
    OR EXISTS (SELECT 1 FROM "workflow_execution_read_brand_dependencies") THEN
    RAISE EXCEPTION 'Refusing to drop the unused tables: one still holds rows';
  END IF;
END $$;
DROP TABLE "ad_optimization_audit_logs";
DROP TABLE "ad_optimization_configs";
DROP TABLE "ad_optimization_recommendations";
DROP TABLE "workflow_execution_read_brand_dependencies";
DROP TABLE "workflow_execution_read_scopes";
DROP FUNCTION "guard_workflow_execution_read_append_only"();
DROP FUNCTION "guard_workflow_execution_read_scope"();
ALTER TABLE "organizations" DROP COLUMN "proactiveWelcomeDismissed";
ALTER TABLE "members" DROP COLUMN "authProviderMembershipId";
ALTER TABLE "agent_messages" DROP COLUMN "toolResults";
ALTER TABLE "knowledge_source_conflicts"
  DROP COLUMN "decidedAt",
  DROP COLUMN "decidedByUserId";
ALTER TABLE "settings"
  DROP COLUMN "isMenuCollapsed",
  DROP COLUMN "isSidebarProgressCollapsed",
  DROP COLUMN "isAgentAssetsPanelOpen";
