-- Run time of media generation, per media type and model, over the last 7 days (#11704).
--
-- Read-only. `generationCompletedAt` is written once, by the first write that
-- moves a PROCESSING ingredient to GENERATED or UPLOADED
-- (collections/ingredients/utils/generation-completion-stamp.util.ts), so the
-- run is `generationCompletedAt - createdAt`: our queue, the provider, any
-- polling gap and our own post-processing, as one number. Jobs that finished
-- before that stamp shipped have no completion time and are left out.
--
--   psql "$READ_ONLY_DATABASE_URL" -f scripts/reports/generation-run-time.sql
--
-- Seconds. `jobs` is how many finished jobs the row counts; read a row with
-- few jobs as a hint, not a result.
SELECT
  "category",
  COALESCE("modelUsed", '(unknown)') AS model,
  COUNT(*) AS jobs,
  ROUND(percentile_cont(0.5) WITHIN GROUP (ORDER BY run)::numeric, 1) AS p50_seconds,
  ROUND(percentile_cont(0.95) WITHIN GROUP (ORDER BY run)::numeric, 1) AS p95_seconds
FROM (
  SELECT
    "category",
    "modelUsed",
    EXTRACT(EPOCH FROM ("generationCompletedAt" - "createdAt")) AS run
  FROM "ingredients"
  WHERE "isDeleted" = false
    AND "category" NOT IN ('TEXT', 'SOURCE', 'INGREDIENT')
    AND "generationCompletedAt" IS NOT NULL
    AND "generationCompletedAt" >= NOW() - INTERVAL '7 days'
    AND "generationCompletedAt" >= "createdAt"
) AS runs
GROUP BY "category", COALESCE("modelUsed", '(unknown)')
ORDER BY p95_seconds DESC, jobs DESC;
