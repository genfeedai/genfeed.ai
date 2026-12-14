-- X creators and posts in the outlier library (#13149). Expand only: both
-- platform checks accept 'twitter' next to the platforms they already accept,
-- so every existing row still passes.

ALTER TABLE "outlier_creators"
  DROP CONSTRAINT IF EXISTS "outlier_creators_platform_check",
  ADD CONSTRAINT "outlier_creators_platform_check"
    CHECK ("platform" IN ('youtube', 'instagram', 'tiktok', 'twitter'));

ALTER TABLE "outlier_posts"
  DROP CONSTRAINT IF EXISTS "outlier_posts_platform_check",
  ADD CONSTRAINT "outlier_posts_platform_check"
    CHECK ("platform" IN ('youtube', 'instagram', 'tiktok', 'twitter'));
