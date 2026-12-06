-- The per-scene read of a video picked as reference (#12295), kept with the
-- video so it is read, and charged, once. Expand only: a new table, nothing
-- existing changes. A row follows its video's organization through the
-- composite key, so a read can never belong to another tenant's video. The
-- key is DEFERRABLE INITIALLY IMMEDIATE like the other organization-scoped
-- keys, so a brand relocation can move the video and its read in one commit.

CREATE TABLE "reference_scene_reads" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "ingredientId" TEXT NOT NULL,
  "durationSeconds" DOUBLE PRECISION NOT NULL,
  "scenes" JSONB NOT NULL,
  "creditsCharged" DOUBLE PRECISION NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "reference_scene_reads_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "reference_scene_reads_ingredient_org_key"
  ON "reference_scene_reads" ("ingredientId", "organizationId");

CREATE INDEX "reference_scene_reads_organization_idx"
  ON "reference_scene_reads" ("organizationId");

ALTER TABLE "reference_scene_reads"
  ADD CONSTRAINT "reference_scene_reads_organizationId_fkey"
    FOREIGN KEY ("organizationId") REFERENCES "organizations"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "reference_scene_reads"
  ADD CONSTRAINT "reference_scene_reads_ingredientId_organizationId_fkey"
    FOREIGN KEY ("ingredientId", "organizationId")
    REFERENCES "ingredients" ("id", "organizationId")
    ON DELETE CASCADE ON UPDATE CASCADE
    DEFERRABLE INITIALLY IMMEDIATE;
