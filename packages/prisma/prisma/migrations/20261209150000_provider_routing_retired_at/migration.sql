-- Provider-driven model catalog, phase 3.
-- retiredAt: when an operator retired the provider. Its platform models are
-- retired with it, and Fetch now, approval and the provider's watcher refuse
-- it until the provider is restored.
ALTER TABLE "provider_routing_settings" ADD COLUMN "retiredAt" TIMESTAMP(3);
