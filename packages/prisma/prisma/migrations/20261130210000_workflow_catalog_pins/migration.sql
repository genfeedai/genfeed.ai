-- The default workflows an admin refresh applied on top of the catalog pin built
-- into the release (#11492). Expand only: one new, empty table, nothing existing
-- changes. A running build ignores a row whose commit is not newer than its own
-- pin, so an empty table and a missing row both mean "use the pin".

CREATE TABLE "workflow_catalog_pins" (
  "id" TEXT NOT NULL,
  "key" TEXT NOT NULL DEFAULT 'default',
  "repository" TEXT NOT NULL,
  "commit" TEXT NOT NULL,
  "committedAt" TIMESTAMP(3) NOT NULL,
  "workflows" JSONB NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "workflow_catalog_pins_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "workflow_catalog_pins_key_key" ON "workflow_catalog_pins" ("key");
