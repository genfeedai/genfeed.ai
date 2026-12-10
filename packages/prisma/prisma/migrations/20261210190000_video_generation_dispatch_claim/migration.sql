CREATE TABLE "video_generation_dispatches" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "sourceActionId" TEXT NOT NULL,
  "ingredientId" TEXT NOT NULL,
  "ingredientIds" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "expectedOutputs" INTEGER NOT NULL DEFAULT 1,
  "state" TEXT NOT NULL DEFAULT 'active',
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "video_generation_dispatches_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "video_generation_dispatches_state_check" CHECK ("state" IN ('active', 'failed'))
);
CREATE UNIQUE INDEX "video_generation_dispatches_source_key" ON "video_generation_dispatches"("organizationId", "sourceActionId");
CREATE INDEX "video_generation_dispatches_organizationId_ingredientId_idx" ON "video_generation_dispatches"("organizationId", "ingredientId");
