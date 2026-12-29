-- Delete the retired copies of system workflows and their run records (#14493).
--
-- Deploys used to install a copy of every system workflow in each organization.
-- `20260828120000_immutable_workflow_versions` retired the copies whose steps no
-- longer exist by soft-deleting them. The platform schedule sweep reads a
-- soft-deleted copy as the organization opting out, so scheduled agents never
-- started in those organizations.
--
-- A copy is deleted only when it is exactly what that migration retired: soft
-- deleted, written by the seeder, still on the version the migration created
-- (`wv_legacy_<id>`) and made only of retired steps. A workflow an organization
-- installed, or a working copy it paused or deleted, never matches and still
-- counts as its choice.
--
-- The copies ran every minute, so they can hold many runs. Runs go first, in
-- batches of 5,000 that commit one by one, so a concurrent write waits at most
-- one batch. COMMIT inside DO is allowed only outside a transaction block: keep
-- this as the migration's only statement.
--
-- Idempotent: an interrupted run can simply be applied again.
DO $$
DECLARE
  retired_ids TEXT[];
  batch_deleted BIGINT;
  executions_deleted BIGINT := 0;
  workflows_deleted BIGINT := 0;
BEGIN
  SELECT COALESCE(array_agg(workflow."id"), '{}')
  INTO retired_ids
  FROM "workflows" AS workflow
  JOIN "workflow_versions" AS version
    ON version."id" = workflow."currentVersionId"
  WHERE workflow."isDeleted"
    AND workflow."currentVersionId" = 'wv_legacy_' || workflow."id"
    AND workflow."metadata"->>'sourceType' = 'seeded-template'
    AND workflow."metadata"->'systemWorkflow'->>'kind' = 'system-workflow'
    AND workflow."metadata"->'systemWorkflow'->>'owner' = 'genfeed'
    AND workflow."metadata"->'systemWorkflow'->'immutable' = 'true'::jsonb
    AND jsonb_array_length(version."graph"->'nodes') > 0
    AND NOT EXISTS (
      SELECT 1
      FROM jsonb_array_elements(version."graph"->'nodes') AS node
      WHERE COALESCE(node->'data'->'config'->>'actionId', '') NOT IN (
        'adOptimization',
        'adSyncGoogle',
        'adSyncMeta',
        'adSyncTikTok',
        'agentCampaignOrchestration',
        'agentCampaignTriggerEvaluation',
        'aiInfluencerDailyPosts',
        'analyticsFacebookSync',
        'analyticsGenericSync',
        'analyticsSocialSync',
        'analyticsThreadsSync',
        'analyticsTwitterSync',
        'contentEngineProduction',
        'contentPipelineAutopilot',
        'harnessWinnerPromotionSweep',
        'livestreamBotSessionProcessing',
        'outreachCampaignDispatch',
        'paidCreativeResearchIngestion',
        'proactiveAgentStrategies',
        'replyBotPolling',
        'restreamChatIngest',
        'socialTriggerPolling',
        'trendSummaryNotifications',
        'youtubeAnalyticsSync'
      )
    );

  LOOP
    DELETE FROM "workflow_executions"
    WHERE "id" IN (
      SELECT execution."id"
      FROM "workflow_executions" AS execution
      WHERE execution."workflowId" = ANY(retired_ids)
      LIMIT 5000
    );

    GET DIAGNOSTICS batch_deleted = ROW_COUNT;
    executions_deleted := executions_deleted + batch_deleted;
    COMMIT;
    EXIT WHEN batch_deleted = 0;
  END LOOP;

  DELETE FROM "workflows" WHERE "id" = ANY(retired_ids);
  GET DIAGNOSTICS workflows_deleted = ROW_COUNT;

  INSERT INTO "data_backfills" ("id", "report")
  VALUES (
    'delete_retired_workflow_copies_20261225',
    jsonb_build_object(
      'executionsDeleted', executions_deleted,
      'workflowsDeleted', workflows_deleted
    )
  )
  ON CONFLICT ("id") DO UPDATE SET
    "completedAt" = CURRENT_TIMESTAMP,
    "report" = EXCLUDED."report";
END
$$;
