-- When a buyer asked to open their event photos in Genfeed. The magic link sent
-- to the order email signs them in, and that session imports the photos.

ALTER TABLE "event_orders" ADD COLUMN "claimRequestedAt" TIMESTAMP(3);
