-- Mark the rows the activity feed already folds into another one (issue
-- #13774), by the rules the recording API applies to new rows
-- (`foldActivities` in apps/server/api/src/services/activity-recording):
--
-- * a post's older events point at its newest event;
-- * a credit charge points at the newest row of the one asset it paid for. The
--   asset is the one the charge, or the hold it settled, recorded; failing
--   that, the asset that shares the hold's action id. A charge for several
--   assets, for none, for another brand's asset, or settled outside the day
--   before and the week after the asset was created stays on its own.
--
-- Both sides always belong to the row's own organization. The ledger is only
-- read.
--
-- Walks the primary key in batches of 2,000 rows and commits after each one,
-- so a concurrent write waits at most one batch. The walk stops at the newest
-- id present when it starts. COMMIT inside DO is allowed only outside a
-- transaction block: keep this as the migration's only statement. `updatedAt`
-- is untouched. Idempotent: a row that already holds the right mark is skipped.
DO $$
DECLARE
  last_id TEXT := '';
  upper_bound TEXT;
  batch_ids TEXT[];
  batch_updated BIGINT;
  posts_marked BIGINT := 0;
  charges_marked BIGINT := 0;
BEGIN
  SELECT max("id") INTO upper_bound FROM "activities";

  LOOP
    SELECT array_agg("id" ORDER BY "id")
    INTO batch_ids
    FROM (
      SELECT "id"
      FROM "activities"
      WHERE "id" > last_id
        AND "id" <= upper_bound
      ORDER BY "id"
      LIMIT 2000
    ) AS batch;

    EXIT WHEN batch_ids IS NULL;

    UPDATE "activities" AS a
    SET "foldedIntoId" = NULLIF(mark."standInId", a."id")
    FROM (
      SELECT event."id", newest."id" AS "standInId"
      FROM "activities" AS event
      CROSS JOIN LATERAL (
        SELECT stand_in."id"
        FROM "activities" AS stand_in
        WHERE stand_in."organizationId" = event."organizationId"
          AND stand_in."entityId" = event."entityId"
          AND stand_in."isDeleted" = false
          AND stand_in."action" IN (
            'post.lifecycle.transition',
            'content-publish-published'
          )
        ORDER BY stand_in."createdAt" DESC, stand_in."id" DESC
        LIMIT 1
      ) AS newest
      WHERE event."id" = ANY (batch_ids)
        AND event."isDeleted" = false
        AND event."entityModel" IS DISTINCT FROM 'CreditTransaction'
        AND event."action" IN (
          'post.lifecycle.transition',
          'content-publish-published'
        )
    ) AS mark
    WHERE a."id" = mark."id"
      AND a."foldedIntoId" IS DISTINCT FROM NULLIF(mark."standInId", a."id");

    GET DIAGNOSTICS batch_updated = ROW_COUNT;
    posts_marked := posts_marked + batch_updated;

    UPDATE "activities" AS a
    SET "foldedIntoId" = mark."standInId"
    FROM (
      SELECT charge_row."id", newest."id" AS "standInId"
      FROM "activities" AS charge_row
      JOIN "credit_transactions" AS charge
        ON charge."id" = charge_row."entityId"
        AND charge."organizationId" = charge_row."organizationId"
        AND charge."isDeleted" = false
        AND charge."category" = 'deduct'
        AND charge."amount" > 0
      LEFT JOIN "credit_reservations" AS hold
        ON hold."id" = charge."reservationId"
      -- The one asset id the charge or its hold names outright.
      CROSS JOIN LATERAL (
        SELECT COALESCE(
          CASE jsonb_typeof(charge."metadata" -> 'assetId')
            WHEN 'string'
              THEN NULLIF(btrim(charge."metadata" ->> 'assetId', E' \t\r\n'), '')
          END,
          CASE
            WHEN charge."referenceType" IN (
              'agent-media:generation',
              'agent-media:voice-generation'
            )
              THEN NULLIF(charge."referenceId", '')
          END,
          CASE
            WHEN hold."workloadType" = 'media-generation'
              THEN NULLIF(hold."workloadId", '')
          END
        ) AS "assetId"
      ) AS named
      -- Otherwise every output they list. Workflow outputs count only for the
      -- operations this charge billed.
      CROSS JOIN LATERAL (
        SELECT CASE
          WHEN named."assetId" IS NOT NULL THEN ARRAY[named."assetId"]
          ELSE ARRAY(
            SELECT DISTINCT artifact."value" ->> 'ingredientId'
            FROM (
              SELECT charge."metadata" -> 'completedArtifacts' AS "list"
              UNION ALL
              SELECT hold."metadata" -> 'completedArtifacts'
              UNION ALL
              SELECT operation."value" -> 'artifacts'
              FROM jsonb_array_elements(
                CASE jsonb_typeof(
                  hold."metadata" -> 'workflowFunding' -> 'operations'
                )
                  WHEN 'array'
                    THEN hold."metadata" -> 'workflowFunding' -> 'operations'
                  ELSE '[]'::jsonb
                END
              ) AS operation
              WHERE EXISTS (
                SELECT 1
                FROM jsonb_array_elements(
                  CASE jsonb_typeof(charge."metadata" -> 'workflowOperations')
                    WHEN 'array' THEN charge."metadata" -> 'workflowOperations'
                    ELSE '[]'::jsonb
                  END
                ) AS billed
                WHERE billed."value" -> 'operationId'
                    = operation."value" -> 'operationId'
                  AND CASE
                    WHEN billed."value" ->> 'credits'
                      ~ '^[0-9]+(\.[0-9]+)?([eE][+-]?[0-9]+)?$'
                      THEN (billed."value" ->> 'credits')::numeric > 0
                    ELSE false
                  END
              )
            ) AS source
            CROSS JOIN LATERAL jsonb_array_elements(
              CASE jsonb_typeof(source."list")
                WHEN 'array' THEN source."list"
                ELSE '[]'::jsonb
              END
            ) AS artifact
            WHERE jsonb_typeof(artifact."value" -> 'ingredientId') = 'string'
              AND artifact."value" ->> 'ingredientId' <> ''
          )
        END AS "assetIds"
      ) AS recorded
      CROSS JOIN LATERAL (
        SELECT NULLIF(
          COALESCE(
            charge."brandId",
            CASE jsonb_typeof(charge."metadata" -> 'brandId')
              WHEN 'string' THEN charge."metadata" ->> 'brandId'
            END
          ),
          ''
        ) AS "brandId"
      ) AS filed
      CROSS JOIN LATERAL (
        SELECT min(asset."id") AS "id", min(asset."createdAt") AS "createdAt"
        FROM (
          SELECT i."id", i."createdAt", i."brandId"
          FROM "ingredients" AS i
          WHERE cardinality(recorded."assetIds") = 1
            AND i."id" = recorded."assetIds"[1]
            AND i."organizationId" = charge."organizationId"
            AND i."isDeleted" = false
          UNION ALL
          SELECT i."id", i."createdAt", i."brandId"
          FROM "ingredients" AS i
          WHERE cardinality(recorded."assetIds") = 0
            AND hold."workloadId" <> ''
            AND i."sourceActionId" = hold."workloadId"
            AND i."organizationId" = charge."organizationId"
            AND i."isDeleted" = false
        ) AS asset
        WHERE filed."brandId" IS NULL
          OR asset."brandId" IS NULL
          OR asset."brandId" = filed."brandId"
        HAVING count(*) = 1
      ) AS paid
      CROSS JOIN LATERAL (
        SELECT stand_in."id"
        FROM "activities" AS stand_in
        WHERE stand_in."organizationId" = charge_row."organizationId"
          AND stand_in."entityId" = paid."id"
          AND stand_in."isDeleted" = false
          AND stand_in."action" IN (
            'image-processing', 'image-generated', 'image-failed',
            'video-processing', 'video-generated', 'video-completed',
            'video-failed', 'video-scheduled',
            'music-processing', 'music-generated', 'music-failed',
            'video-reframe-processing', 'video-reframe-completed',
            'video-reframe-failed',
            'video-upscale-processing', 'video-upscale-completed',
            'video-upscale-failed',
            'image-reframe-processing', 'image-reframe-completed',
            'image-reframe-failed',
            'image-upscale-processing', 'image-upscale-completed',
            'image-upscale-failed',
            'voice-processing', 'voice-generated', 'voice-failed'
          )
        ORDER BY stand_in."createdAt" DESC, stand_in."id" DESC
        LIMIT 1
      ) AS newest
      WHERE charge_row."id" = ANY (batch_ids)
        AND charge_row."isDeleted" = false
        AND charge_row."entityModel" = 'CreditTransaction'
        AND charge_row."action" IS NOT NULL
        AND charge."createdAt" >= paid."createdAt" - INTERVAL '1 day'
        AND charge."createdAt" <= paid."createdAt" + INTERVAL '7 days'
    ) AS mark
    WHERE a."id" = mark."id"
      AND a."foldedIntoId" IS DISTINCT FROM mark."standInId";

    GET DIAGNOSTICS batch_updated = ROW_COUNT;
    charges_marked := charges_marked + batch_updated;

    last_id := batch_ids[array_upper(batch_ids, 1)];
    COMMIT;
  END LOOP;

  INSERT INTO "data_backfills" ("id", "report")
  VALUES (
    'activity_folded_into_20261220',
    jsonb_build_object(
      'postEventsMarked', posts_marked,
      'chargesMarked', charges_marked
    )
  )
  ON CONFLICT ("id") DO UPDATE SET
    "completedAt" = CURRENT_TIMESTAMP,
    "report" = EXCLUDED."report";
END
$$;
