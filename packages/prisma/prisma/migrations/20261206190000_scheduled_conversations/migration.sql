CREATE TABLE "scheduled_conversations" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "brandId" TEXT NOT NULL,
  "threadId" TEXT,
  "label" TEXT NOT NULL,
  "agentType" TEXT NOT NULL DEFAULT 'general',
  "prompt" TEXT NOT NULL,
  "schedule" TEXT NOT NULL,
  "timezone" TEXT NOT NULL DEFAULT 'UTC',
  "isEnabled" BOOLEAN NOT NULL DEFAULT true,
  "scheduleInitiatingActor" JSONB,
  "lastRunAt" TIMESTAMP(3),
  "lastExecutionId" TEXT,
  "lastError" TEXT,
  "isDeleted" BOOLEAN NOT NULL DEFAULT false,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "scheduled_conversations_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "scheduled_conversations_org_brand_deleted_created_idx"
  ON "scheduled_conversations"("organizationId", "brandId", "isDeleted", "createdAt" DESC);
CREATE INDEX "scheduled_conversations_enabled_idx"
  ON "scheduled_conversations"("isEnabled", "isDeleted");

ALTER TABLE "scheduled_conversations" ADD CONSTRAINT "scheduled_conversations_organizationId_fkey"
  FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "scheduled_conversations" ADD CONSTRAINT "scheduled_conversations_userId_fkey"
  FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "scheduled_conversations" ADD CONSTRAINT "scheduled_conversations_brandId_organizationId_fkey"
  FOREIGN KEY ("brandId", "organizationId") REFERENCES "brands"("id", "organizationId") ON DELETE RESTRICT ON UPDATE CASCADE DEFERRABLE INITIALLY IMMEDIATE;
ALTER TABLE "scheduled_conversations" ADD CONSTRAINT "scheduled_conversations_threadId_organizationId_fkey"
  FOREIGN KEY ("threadId", "organizationId") REFERENCES "agent_threads"("id", "organizationId") ON DELETE RESTRICT ON UPDATE CASCADE DEFERRABLE INITIALLY IMMEDIATE;
