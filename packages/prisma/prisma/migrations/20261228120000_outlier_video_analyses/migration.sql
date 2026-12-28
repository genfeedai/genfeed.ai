-- What an AI saw in the top outlier videos (#12311). Two new tables, nothing
-- existing changes. An analysis outlives the outlier post it is about, so it has
-- no foreign key: that is what keeps a video from ever being analysed twice.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TABLE "outlier_video_analyses" (
  "id" TEXT NOT NULL,
  "platform" TEXT NOT NULL,
  "externalId" TEXT NOT NULL,
  "creatorId" TEXT NOT NULL,
  "weekStart" TIMESTAMP(3) NOT NULL,
  "status" TEXT NOT NULL,
  "failureReason" TEXT,
  "videoFormat" TEXT,
  "seen" JSONB,
  "guess" TEXT,
  "model" TEXT NOT NULL,
  "analyzerVersion" TEXT NOT NULL,
  "costUsd" DECIMAL(10,6),
  "analysedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "outlier_video_analyses_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "outlier_video_analyses_platform_externalId_key"
  ON "outlier_video_analyses"("platform", "externalId");
CREATE INDEX "outlier_video_analyses_creatorId_idx"
  ON "outlier_video_analyses"("creatorId");
CREATE INDEX "outlier_video_analyses_status_analysedAt_idx"
  ON "outlier_video_analyses"("status", "analysedAt");

CREATE TABLE "outlier_analysis_budgets" (
  "id" TEXT NOT NULL,
  "weekStart" TIMESTAMP(3) NOT NULL,
  "claimed" INTEGER NOT NULL DEFAULT 0,
  "spentUsd" DECIMAL(10,6) NOT NULL DEFAULT 0,
  "overrunVersion" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "outlier_analysis_budgets_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "outlier_analysis_budgets_weekStart_key"
  ON "outlier_analysis_budgets"("weekStart");

COMMIT;
