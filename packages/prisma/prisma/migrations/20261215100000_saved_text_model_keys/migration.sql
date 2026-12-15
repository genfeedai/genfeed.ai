-- Saved text models are catalog keys: generation calls the saved value as is.
-- The settings pickers used to save the model's record id instead (#13301).
--
-- A value that names a text model by id or key becomes its key. A value that
-- names another kind of model, a deleted model, or nothing at all (an id whose
-- model is gone) is cleared, so the brand or organization inherits again. A
-- provider-style key outside the catalog ("vendor/model") is kept.

CREATE FUNCTION pg_temp.saved_text_model_key(saved TEXT, owner_id TEXT)
RETURNS TEXT
LANGUAGE sql
STABLE
AS $$
  SELECT CASE
    WHEN matched."key" IS NULL THEN
      CASE WHEN saved LIKE '%/%' THEN saved END
    WHEN matched."category" = 'text' AND NOT matched."isDeleted" THEN matched."key"
  END
  FROM (SELECT 1) AS one
  LEFT JOIN LATERAL (
    SELECT m."key", m."category", m."isDeleted"
    FROM "models" m
    WHERE (m."id" = saved OR m."key" = saved)
      AND (m."organizationId" IS NULL OR m."organizationId" = owner_id)
    ORDER BY (m."id" = saved) DESC
    LIMIT 1
  ) matched ON TRUE
$$;

UPDATE "organization_settings" s
SET
  "defaultModel" = pg_temp.saved_text_model_key(s."defaultModel", s."organizationId"),
  "defaultModelReview" = pg_temp.saved_text_model_key(s."defaultModelReview", s."organizationId"),
  "defaultModelUpdate" = pg_temp.saved_text_model_key(s."defaultModelUpdate", s."organizationId")
WHERE s."defaultModel" IS NOT NULL
  OR s."defaultModelReview" IS NOT NULL
  OR s."defaultModelUpdate" IS NOT NULL;

UPDATE "brands" b
SET "agentConfig" = (b."agentConfig" - 'defaultModel') || jsonb_strip_nulls(
  jsonb_build_object(
    'defaultModel',
    pg_temp.saved_text_model_key(b."agentConfig" ->> 'defaultModel', b."organizationId")
  )
)
WHERE jsonb_typeof(b."agentConfig") = 'object'
  AND b."agentConfig" ? 'defaultModel';

UPDATE "brands" b
SET "agentConfig" = jsonb_set(
  b."agentConfig",
  '{platformOverrides}',
  (
    SELECT jsonb_object_agg(
      entry.platform,
      CASE
        WHEN jsonb_typeof(entry.override) = 'object' AND entry.override ? 'defaultModel'
          THEN (entry.override - 'defaultModel') || jsonb_strip_nulls(
            jsonb_build_object(
              'defaultModel',
              pg_temp.saved_text_model_key(entry.override ->> 'defaultModel', b."organizationId")
            )
          )
        ELSE entry.override
      END
    )
    FROM jsonb_each(b."agentConfig" -> 'platformOverrides') AS entry(platform, override)
  )
)
WHERE jsonb_typeof(b."agentConfig" -> 'platformOverrides') = 'object'
  AND b."agentConfig" -> 'platformOverrides' <> '{}'::jsonb;

DROP FUNCTION pg_temp.saved_text_model_key(TEXT, TEXT);
