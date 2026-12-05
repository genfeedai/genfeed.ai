-- An organization stores only the models it changed (#12318). Its available
-- models are computed: catalog models (platform, public, RECOMMENDED or
-- AVAILABLE) plus its own models, minus "disabledModelKeys", plus
-- "enabledModelKeys". This migration converts the old full copy in
-- "enabledModelIds" so every organization keeps its current available set,
-- minus retired and inactive models. Entries match a model by id or key.
--
-- "enabledModelIds" stays in the table for one release: the schema no longer
-- declares it, and the column is dropped by a later migration.

ALTER TABLE "organization_settings"
  ADD COLUMN "disabledModelKeys" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  ADD COLUMN "enabledModelKeys" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];

WITH callable AS (
  SELECT
    m."id",
    m."key",
    m."organizationId",
    (
      m."organizationId" IS NULL
      AND m."isPublic" = true
      AND m."lifecycle" IN ('RECOMMENDED', 'AVAILABLE')
    ) AS "isPlatformBase"
  FROM "models" m
  WHERE m."isDeleted" = false
    AND m."isActive" = true
    AND m."isProviderVariant" = false
    AND m."lifecycle" <> 'RETIRED'
),
listed AS (
  SELECT DISTINCT s."id" AS "settingId", c."key", c."isPlatformBase", c."organizationId"
  FROM "organization_settings" s
  JOIN callable c
    ON (c."id" = ANY(s."enabledModelIds") OR c."key" = ANY(s."enabledModelIds"))
  WHERE c."organizationId" IS NULL OR c."organizationId" = s."organizationId"
),
converted AS (
  SELECT
    s."id",
    COALESCE(
      (
        SELECT array_agg(c."key" ORDER BY c."key")
        FROM callable c
        WHERE c."isPlatformBase"
          AND NOT EXISTS (
            SELECT 1 FROM listed l WHERE l."settingId" = s."id" AND l."key" = c."key"
          )
      ),
      ARRAY[]::TEXT[]
    ) AS "disabledModelKeys",
    COALESCE(
      (
        SELECT array_agg(l."key" ORDER BY l."key")
        FROM listed l
        WHERE l."settingId" = s."id"
          AND NOT l."isPlatformBase"
          AND l."organizationId" IS NULL
      ),
      ARRAY[]::TEXT[]
    ) AS "enabledModelKeys"
  FROM "organization_settings" s
  -- An empty list, or one that names no callable model, converts to no
  -- overrides: the organization gets the catalog instead of nothing.
  WHERE EXISTS (SELECT 1 FROM listed l WHERE l."settingId" = s."id")
)
UPDATE "organization_settings" s
SET
  "disabledModelKeys" = converted."disabledModelKeys",
  "enabledModelKeys" = converted."enabledModelKeys"
FROM converted
WHERE s."id" = converted."id";
