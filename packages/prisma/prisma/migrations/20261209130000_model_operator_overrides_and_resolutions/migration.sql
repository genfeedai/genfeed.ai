-- Provider-driven model catalog, phase 1.
-- operatorOverriddenFields: seed-owned fields an operator edited on a platform
-- model; the deploy-time catalog sync stops writing those, so an approval or a
-- correction is not undone by the next deploy.
-- resolutions / defaultResolution: the resolution choices a model offers, read
-- from its provider schema (or the catalog) instead of a code table, so a model
-- approved from the provider list renders its resolution picker.
ALTER TABLE "models"
  ADD COLUMN "operatorOverriddenFields" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  ADD COLUMN "resolutions" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  ADD COLUMN "defaultResolution" TEXT;
