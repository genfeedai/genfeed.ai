-- A post whose collection failed because its account's login or permission had
-- expired was switched off for good (#10989). Code now keeps such posts
-- enabled; this switches the existing ones back on and makes them due.
--
-- Meta reports these failures as HTTP 400, which was stored as the generic
-- 'analytics.collection_failed', so that code counts on Meta platforms only.
-- A post the provider really rejects is switched off again on its next try.
UPDATE "posts"
SET "isAnalyticsEnabled" = true,
    "analyticsNextCollectAt" = now()
WHERE "isDeleted" = false
  AND "isAnalyticsEnabled" = false
  AND "analyticsCollectionState" = 'failed'
  AND (
    "analyticsCollectionError"->>'code' = 'analytics.authentication_failed'
    OR (
      "analyticsCollectionError"->>'code' = 'analytics.collection_failed'
      AND "platform" IN ('instagram', 'facebook', 'threads')
    )
  );
