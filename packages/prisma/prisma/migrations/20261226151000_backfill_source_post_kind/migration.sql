-- Classify every collected post from what `raw` holds (#13109). The rules are those
-- of `classifySourcePostPublication`; the migration test runs both on the same rows.
--
-- `raw.inReplyToId` is the replied-to ACCOUNT on X, so "inReplyToExternalId" stays
-- null: the replied-to post was never stored. Neither was a quoted post, so no row
-- becomes QUOTE here. X rows without reply state stay null and are counted in the
-- report as `unclassified`.
--
-- Walks the primary key in batches of 2,000 and commits after each one. COMMIT
-- inside DO is allowed only outside a transaction block: keep this as the
-- migration's only statement. `updatedAt` is untouched. Only null kinds are
-- written, so an interrupted run can simply be applied again.
DO $$
DECLARE
  last_id TEXT := '';
  upper_bound TEXT;
  batch_ids TEXT[];
BEGIN
  SELECT max("id") INTO upper_bound FROM "source_posts";

  LOOP
    SELECT array_agg("id" ORDER BY "id")
    INTO batch_ids
    FROM (
      SELECT "id"
      FROM "source_posts"
      WHERE "id" > last_id
        AND "id" <= upper_bound
      ORDER BY "id"
      LIMIT 2000
    ) AS batch;

    EXIT WHEN batch_ids IS NULL;

    -- One pass over the batch, no self-join: a join here can pick a quadratic plan
    -- when the table has no fresh statistics.
    UPDATE "source_posts"
    SET "kind" = CASE
      WHEN jsonb_typeof("raw"->'inReplyToId') IN ('string', 'number')
        AND btrim("raw"->>'inReplyToId') <> ''
        THEN CASE
          WHEN jsonb_typeof("raw"->'authorId') IN ('string', 'number')
            AND btrim("raw"->>'authorId') = btrim("raw"->>'inReplyToId')
            THEN 'THREAD_SEGMENT'
          ELSE 'REPLY'
        END
      WHEN jsonb_typeof("raw") = 'object' AND "raw" ? 'inReplyToId' THEN 'POST'
      WHEN lower(btrim("platform")) NOT IN ('twitter', 'x') THEN 'POST'
      ELSE 'REPLY'
    END::"SourcePostKind"
    WHERE "id" = ANY(batch_ids)
      AND "kind" IS NULL
      -- Skip what cannot be told: X, no reply state, no leading mention.
      AND NOT (
        lower(btrim("platform")) IN ('twitter', 'x')
        AND NOT (jsonb_typeof("raw") = 'object' AND "raw" ? 'inReplyToId')
        AND COALESCE("text", '') !~ '^\s*@'
      );

    last_id := batch_ids[array_upper(batch_ids, 1)];
    COMMIT;
  END LOOP;

  INSERT INTO "data_backfills" ("id", "report")
  SELECT
    'source_post_kind_20261226',
    jsonb_build_object(
      'posts', count(*) FILTER (WHERE "kind" = 'POST'),
      'replies', count(*) FILTER (WHERE "kind" = 'REPLY'),
      'threadSegments', count(*) FILTER (WHERE "kind" = 'THREAD_SEGMENT'),
      'unclassified', count(*) FILTER (WHERE "kind" IS NULL)
    )
  FROM "source_posts"
  WHERE "id" <= upper_bound
  ON CONFLICT ("id") DO UPDATE SET
    "completedAt" = CURRENT_TIMESTAMP,
    "report" = EXCLUDED."report";
END
$$;
