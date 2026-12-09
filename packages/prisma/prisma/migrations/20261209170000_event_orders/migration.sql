-- Event page orders (genfeed.ai/christmas): a buyer with no account pays once,
-- and the photos are delivered by a private emailed link.

CREATE TABLE "event_orders" (
    "id" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "locale" TEXT NOT NULL DEFAULT 'en',
    "status" TEXT NOT NULL DEFAULT 'pending',
    "lookKeys" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "amountCents" INTEGER NOT NULL DEFAULT 0,
    "currency" TEXT NOT NULL DEFAULT 'usd',
    "sourceKey" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "attribution" JSONB NOT NULL DEFAULT '{}',
    "costCents" INTEGER NOT NULL DEFAULT 0,
    "claimedUserId" TEXT,
    "paidAt" TIMESTAMP(3),
    "readyAt" TIMESTAMP(3),
    "deliveryEmailSentAt" TIMESTAMP(3),
    "lastLinkEmailAt" TIMESTAMP(3),
    "isDeleted" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "event_orders_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "event_order_checkouts" (
    "id" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "stripeSessionId" TEXT,
    "lookKeys" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "amountCents" INTEGER NOT NULL DEFAULT 0,
    "status" TEXT NOT NULL DEFAULT 'open',
    "paidAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "event_order_checkouts_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "event_order_images" (
    "id" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "lookKey" TEXT NOT NULL,
    "position" INTEGER NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "predictionId" TEXT,
    "storageKey" TEXT,
    "width" INTEGER,
    "height" INTEGER,
    "costCents" INTEGER NOT NULL DEFAULT 0,
    "error" TEXT,
    "startedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "event_order_images_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "event_uploads" (
    "id" TEXT NOT NULL,
    "storageKey" TEXT NOT NULL,
    "contentType" TEXT NOT NULL,
    "sizeBytes" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "event_uploads_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "event_orders_tokenHash_key" ON "event_orders"("tokenHash");
CREATE INDEX "event_orders_email_slug_isDeleted_idx" ON "event_orders"("email", "slug", "isDeleted");
CREATE INDEX "event_orders_status_isDeleted_idx" ON "event_orders"("status", "isDeleted");
CREATE UNIQUE INDEX "event_order_checkouts_stripeSessionId_key" ON "event_order_checkouts"("stripeSessionId");
CREATE INDEX "event_order_checkouts_orderId_status_idx" ON "event_order_checkouts"("orderId", "status");
CREATE UNIQUE INDEX "event_order_images_orderId_lookKey_position_key" ON "event_order_images"("orderId", "lookKey", "position");
CREATE INDEX "event_order_images_orderId_status_idx" ON "event_order_images"("orderId", "status");
CREATE INDEX "event_uploads_createdAt_idx" ON "event_uploads"("createdAt");

ALTER TABLE "event_order_checkouts" ADD CONSTRAINT "event_order_checkouts_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "event_orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "event_order_images" ADD CONSTRAINT "event_order_images_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "event_orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;
