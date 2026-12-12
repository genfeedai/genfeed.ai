-- AlterTable
ALTER TABLE "event_order_checkouts" ADD COLUMN     "filmAddons" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "filmTier" TEXT,
ADD COLUMN     "paymentIntentId" TEXT;

-- CreateTable
CREATE TABLE "event_films" (
    "orderId" TEXT NOT NULL,
    "names" TEXT[],
    "recipient" TEXT NOT NULL,
    "filmType" TEXT NOT NULL,
    "letter" TEXT,
    "sourceKeys" TEXT[],
    "answers" JSONB NOT NULL,
    "addons" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "checkoutLock" TIMESTAMP(3),
    "catalogCommit" TEXT NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "approvedAt" TIMESTAMP(3),
    "emailPhase" TEXT,
    "tier" TEXT NOT NULL,
    "phase" TEXT NOT NULL DEFAULT 'poster',
    "regenerations" INTEGER NOT NULL DEFAULT 0,
    "reviewUntil" TIMESTAMP(3),
    "nextRunAt" TIMESTAMP(3) DEFAULT CURRENT_TIMESTAMP,
    "reminderAt" TIMESTAMP(3),
    "reminderCount" INTEGER NOT NULL DEFAULT 0,
    "unsubscribedAt" TIMESTAMP(3),

    CONSTRAINT "event_films_pkey" PRIMARY KEY ("orderId")
);

-- CreateTable
CREATE TABLE "event_film_items" (
    "id" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "workflowKey" TEXT NOT NULL,
    "runId" TEXT NOT NULL,
    "nodeId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "position" INTEGER NOT NULL DEFAULT 0,
    "narration" TEXT,
    "imagePrompt" TEXT,
    "motionPrompt" TEXT,
    "durationMs" INTEGER,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "predictionId" TEXT,
    "storageKey" TEXT,
    "costCents" INTEGER NOT NULL DEFAULT 0,
    "failureKind" TEXT,
    "completedAt" TIMESTAMP(3),

    CONSTRAINT "event_film_items_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "event_films_nextRunAt_idx" ON "event_films"("nextRunAt");

-- CreateIndex
CREATE INDEX "event_films_reminderAt_idx" ON "event_films"("reminderAt");

-- CreateIndex
CREATE INDEX "event_film_items_runId_idx" ON "event_film_items"("runId");

-- CreateIndex
CREATE UNIQUE INDEX "event_film_items_orderId_kind_position_key" ON "event_film_items"("orderId", "kind", "position");

-- CreateIndex
CREATE UNIQUE INDEX "event_order_checkouts_paymentIntentId_key" ON "event_order_checkouts"("paymentIntentId");

-- AddForeignKey
ALTER TABLE "event_films" ADD CONSTRAINT "event_films_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "event_orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "event_film_items" ADD CONSTRAINT "event_film_items_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "event_films"("orderId") ON DELETE CASCADE ON UPDATE CASCADE;
