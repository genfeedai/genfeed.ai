CREATE TABLE "search_daily_metrics" (
  "credentialId" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "brandId" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "siteUrl" TEXT NOT NULL,
  "day" TEXT NOT NULL,
  "generativeAi" BOOLEAN NOT NULL,
  "clicks" DOUBLE PRECISION NOT NULL,
  "impressions" DOUBLE PRECISION NOT NULL,
  "position" DOUBLE PRECISION,
  PRIMARY KEY ("credentialId", "organizationId", "brandId", "userId", "siteUrl", "day", "generativeAi"),
  CONSTRAINT "search_daily_metrics_credential_org_fkey"
    FOREIGN KEY ("credentialId", "organizationId")
    REFERENCES "credentials"("id", "organizationId")
    ON DELETE CASCADE ON UPDATE CASCADE DEFERRABLE INITIALLY IMMEDIATE,
  CONSTRAINT "search_daily_metrics_scope_fkey"
    FOREIGN KEY ("credentialId", "organizationId", "brandId")
    REFERENCES "credentials"("id", "organizationId", "brandId")
    ON DELETE CASCADE ON UPDATE CASCADE DEFERRABLE INITIALLY IMMEDIATE
);
