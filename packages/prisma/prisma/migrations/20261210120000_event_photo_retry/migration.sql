-- AlterTable
ALTER TABLE "event_order_images" ADD COLUMN "failureKind" TEXT;
ALTER TABLE "event_order_images" ADD COLUMN "regenerations" INTEGER NOT NULL DEFAULT 0;
