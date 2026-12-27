-- Turn off the schedule of every workflow that uses the retired ad
-- optimization actions (#13403).
--
-- The `ads.optimization.*` actions are gone, so an installed copy of the
-- "Ad Optimization" workflow, or a workflow built from it, would fail on every
-- scheduled run. Nothing is deleted: the workflows, their versions and their
-- runs stay. The scheduler drops the cron of a workflow whose schedule is off
-- at its next fire.
--
-- Idempotent: a workflow already off no longer matches.
UPDATE "workflows" AS workflow
SET
  "isScheduleEnabled" = false,
  "scheduleInitiatingActor" = NULL
FROM "workflow_versions" AS version
WHERE version."id" = workflow."currentVersionId"
  AND workflow."isScheduleEnabled"
  AND EXISTS (
    SELECT 1
    FROM jsonb_array_elements(
      CASE jsonb_typeof(version."graph"->'nodes')
        WHEN 'array' THEN version."graph"->'nodes'
        ELSE '[]'::jsonb
      END
    ) AS node
    WHERE node->'data'->'config'->>'actionId' LIKE 'ads.optimization.%'
  );
