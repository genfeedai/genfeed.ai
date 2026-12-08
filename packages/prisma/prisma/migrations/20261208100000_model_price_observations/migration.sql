-- Append-only provider price and promotion observation ledger (#12552).
-- Expand only: adds one platform-catalog table linked to models.

CREATE TABLE "model_price_observations" (
  "id" TEXT NOT NULL,
  "modelId" TEXT NOT NULL,
  "provider" TEXT NOT NULL,
  "endpoint" TEXT NOT NULL,
  "contractVersion" TEXT,
  "eventType" TEXT NOT NULL,
  "currency" TEXT NOT NULL DEFAULT 'USD',
  "rates" JSONB NOT NULL,
  "minUnitPriceUsd" DOUBLE PRECISION,
  "maxUnitPriceUsd" DOUBLE PRECISION,
  "billingUnit" TEXT,
  "isPromotion" BOOLEAN NOT NULL DEFAULT false,
  "promoDiscountPct" DOUBLE PRECISION,
  "promoEndsAt" TIMESTAMP(3),
  "sourceUrl" TEXT,
  "observedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "model_price_observations_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "model_price_observations_model_observed_idx"
  ON "model_price_observations" ("modelId", "observedAt" DESC);

CREATE INDEX "model_price_observations_provider_endpoint_observed_idx"
  ON "model_price_observations" ("provider", "endpoint", "observedAt" DESC);

ALTER TABLE "model_price_observations"
  ADD CONSTRAINT "model_price_observations_modelId_fkey"
    FOREIGN KEY ("modelId") REFERENCES "models"("id")
    ON DELETE CASCADE ON UPDATE CASCADE;
