ALTER TABLE "subscriptions" ADD COLUMN "retainedMemberIds" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[], ADD COLUMN "retentionEffectiveAt" TIMESTAMP(3);
