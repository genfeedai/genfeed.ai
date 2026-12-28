BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE "organization_settings"
  ADD COLUMN "isMarketplaceMemberPurchaseEnabled" BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE "marketplace_purchase_requests" (
  "id" TEXT PRIMARY KEY,
  "organizationId" TEXT NOT NULL REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "requesterId" TEXT NOT NULL REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "listingId" TEXT NOT NULL,
  "listingTitle" TEXT NOT NULL,
  "listingSlug" TEXT NOT NULL,
  "listingRevision" TEXT NOT NULL,
  "creditPrice" INTEGER NOT NULL CHECK ("creditPrice" > 0),
  "status" TEXT NOT NULL DEFAULT 'pending'
    CHECK ("status" IN ('pending', 'processing', 'bought', 'declined', 'cancelled', 'refunded', 'changed')),
  "decidedByUserId" TEXT REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  "purchaseId" TEXT,
  "isDeleted" BOOLEAN NOT NULL DEFAULT false,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL
);
CREATE INDEX "marketplace_requests_buyer_idx"
  ON "marketplace_purchase_requests" ("organizationId", "requesterId", "listingId");
CREATE UNIQUE INDEX "marketplace_requests_open_key"
  ON "marketplace_purchase_requests" ("organizationId", "requesterId", "listingId")
  WHERE NOT "isDeleted" AND "status" IN ('pending', 'processing');

COMMIT;
