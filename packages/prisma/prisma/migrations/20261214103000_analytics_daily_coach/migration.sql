CREATE TABLE "analytics_daily_coaches" (
    "userId" TEXT PRIMARY KEY REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "organizationId" TEXT NOT NULL,
    "brandId" TEXT NOT NULL,
    "timezone" TEXT NOT NULL,
    "localTime" TEXT NOT NULL DEFAULT '22:00',
    "isEnabled" BOOLEAN NOT NULL DEFAULT false,
    "lastDay" TEXT,
    "hit" TEXT,
    "flop" TEXT,
    "nextPost" TEXT,
    "queuedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "analytics_daily_coaches_brandId_organizationId_fkey"
      FOREIGN KEY ("brandId", "organizationId") REFERENCES "brands"("id", "organizationId")
      ON DELETE CASCADE ON UPDATE CASCADE DEFERRABLE INITIALLY IMMEDIATE
);
CREATE INDEX "analytics_daily_coaches_organizationId_brandId_idx" ON "analytics_daily_coaches" ("organizationId", "brandId");
CREATE INDEX "analytics_daily_coaches_isEnabled_userId_idx" ON "analytics_daily_coaches" ("isEnabled", "userId");
