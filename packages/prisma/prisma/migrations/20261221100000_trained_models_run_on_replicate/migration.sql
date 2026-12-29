-- An organization's trained model was registered under the genfeed-ai provider,
-- which no image adapter serves, so every request failed before dispatch
-- (#14049). The trained version lives in Genfeed's Replicate account: run it
-- there by that version and price it from the reviewed Replicate image rate
-- (TRAINED_MODEL_IMAGE_RATE), never the parent model's credits.
-- Only rows whose externalId is a finished training's output version move. A
-- row holding the trainer key or a training id has nothing to run and stays
-- refused. A version another row already serves on Replicate is skipped, so
-- the (provider, endpoint) unique key holds.
UPDATE "models" AS trained
SET "provider" = 'replicate',
    "endpoint" = trained."externalId",
    "cost" = 0,
    "pricingType" = 'flat',
    "providerCostUsd" = 0.025,
    "updatedAt" = CURRENT_TIMESTAMP
WHERE trained."trainingId" IS NOT NULL
  AND trained."organizationId" IS NOT NULL
  AND trained."provider" = 'genfeed-ai'
  AND trained."key" ~ '^genfeedai/[^/:]+/[^/:]+$'
  AND trained."externalId" ~ '^[A-Za-z0-9_-]+/[A-Za-z0-9_.-]+:[a-f0-9]{64}$'
  AND split_part(trained."externalId", ':', 1) <> 'replicate/fast-flux-trainer'
  AND NOT EXISTS (
    SELECT 1 FROM "models" AS existing
    WHERE existing."provider" = 'replicate'
      AND existing."endpoint" = trained."externalId"
  );
