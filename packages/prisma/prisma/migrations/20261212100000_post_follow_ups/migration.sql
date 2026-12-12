-- Follow-ups that publish after a source post is live: quote, repost,
-- reshare and Story promotion (#12897, #12898). The source's provider id is
-- read at delivery time, so a follow-up never depends on an id that does not
-- exist yet.

-- CreateTable
CREATE TABLE "post_follow_ups" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "brandId" TEXT NOT NULL,
    "sourcePostId" TEXT NOT NULL,
    "destinationCredentialId" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "commentary" TEXT NOT NULL DEFAULT '',
    "delayMinutes" INTEGER,
    "scheduledAt" TIMESTAMP(3),
    "dueAt" TIMESTAMP(3),
    "missedTimePolicy" TEXT NOT NULL DEFAULT 'hold',
    "missedTimeWindowMinutes" INTEGER,
    "status" TEXT NOT NULL DEFAULT 'awaiting_approval',
    "heldReason" TEXT,
    "approvalFingerprint" TEXT,
    "approvedAt" TIMESTAMP(3),
    "approvedByUserId" TEXT,
    "createdByUserId" TEXT NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "lastAttemptAt" TIMESTAMP(3),
    "externalId" TEXT,
    "url" TEXT,
    "publishedAt" TIMESTAMP(3),
    "failureCode" TEXT,
    "failureMessage" TEXT,
    "receipt" JSONB NOT NULL DEFAULT '{}',
    "idempotencyKey" TEXT,
    "isDeleted" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "post_follow_ups_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "post_follow_ups_action_check" CHECK ("action" IN ('quote', 'repost', 'reshare', 'story_promotion')),
    CONSTRAINT "post_follow_ups_missed_time_policy_check" CHECK ("missedTimePolicy" IN ('hold', 'publish_late', 'skip')),
    CONSTRAINT "post_follow_ups_status_check" CHECK ("status" IN ('awaiting_approval', 'scheduled', 'publishing', 'published', 'held', 'failed', 'cancelled', 'manual_task')),
    CONSTRAINT "post_follow_ups_timing_check" CHECK ("delayMinutes" IS NOT NULL OR "scheduledAt" IS NOT NULL),
    CONSTRAINT "post_follow_ups_delay_check" CHECK ("delayMinutes" IS NULL OR "delayMinutes" >= 0),
    CONSTRAINT "post_follow_ups_window_check" CHECK ("missedTimeWindowMinutes" IS NULL OR "missedTimeWindowMinutes" > 0),
    CONSTRAINT "post_follow_ups_approval_check" CHECK ("status" = 'awaiting_approval' OR "status" = 'cancelled' OR "approvalFingerprint" IS NOT NULL)
);

-- CreateIndex
CREATE UNIQUE INDEX "post_follow_ups_id_organizationId_key" ON "post_follow_ups"("id", "organizationId");

-- CreateIndex
CREATE UNIQUE INDEX "post_follow_ups_org_idempotency_key" ON "post_follow_ups"("organizationId", "idempotencyKey");

-- CreateIndex
CREATE INDEX "post_follow_ups_org_brand_status_idx" ON "post_follow_ups"("organizationId", "brandId", "isDeleted", "status", "dueAt" ASC);

-- CreateIndex
CREATE INDEX "post_follow_ups_source_idx" ON "post_follow_ups"("organizationId", "sourcePostId", "isDeleted");

-- CreateIndex
CREATE INDEX "post_follow_ups_due_idx" ON "post_follow_ups"("status", "isDeleted", "dueAt" ASC);

-- AddForeignKey
ALTER TABLE "post_follow_ups" ADD CONSTRAINT "post_follow_ups_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "post_follow_ups" ADD CONSTRAINT "post_follow_ups_brand_scope_fkey" FOREIGN KEY ("brandId", "organizationId") REFERENCES "brands"("id", "organizationId") ON DELETE RESTRICT ON UPDATE CASCADE DEFERRABLE INITIALLY IMMEDIATE;

-- AddForeignKey
ALTER TABLE "post_follow_ups" ADD CONSTRAINT "post_follow_ups_source_post_scope_fkey" FOREIGN KEY ("sourcePostId", "organizationId", "brandId") REFERENCES "posts"("id", "organizationId", "brandId") ON DELETE RESTRICT ON UPDATE CASCADE DEFERRABLE INITIALLY IMMEDIATE;

-- AddForeignKey
ALTER TABLE "post_follow_ups" ADD CONSTRAINT "post_follow_ups_credential_scope_fkey" FOREIGN KEY ("destinationCredentialId", "organizationId", "brandId") REFERENCES "credentials"("id", "organizationId", "brandId") ON DELETE RESTRICT ON UPDATE CASCADE DEFERRABLE INITIALLY IMMEDIATE;

-- AddForeignKey
ALTER TABLE "post_follow_ups" ADD CONSTRAINT "post_follow_ups_approvedByUserId_fkey" FOREIGN KEY ("approvedByUserId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "post_follow_ups" ADD CONSTRAINT "post_follow_ups_createdByUserId_fkey" FOREIGN KEY ("createdByUserId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
