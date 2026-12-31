ALTER TABLE "credentials" ADD COLUMN "dataDeletionDueAt" TIMESTAMP(3);

CREATE INDEX "credentials_data_deletion_due_idx" ON "credentials"("platform", "dataDeletionDueAt");
