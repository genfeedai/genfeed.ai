-- An interrupted concurrent build leaves an invalid index behind, and IF NOT
-- EXISTS skips it on the next run. Stop here rather than drop the
-- organization-wide keys while nothing else rejects duplicates (#13110).
-- Reads the catalog only, so there is nothing to undo when it stops.
DO $$
DECLARE
  broken text;
BEGIN
  SELECT string_agg(key_name, ', ')
  INTO broken
  FROM unnest(ARRAY[
    'social_messages_brand_external_key',
    'social_messages_unbranded_external_key',
    'social_messages_inbound_external_key',
    'social_conversations_brand_external_key',
    'social_conversations_unbranded_external_key',
    'social_conversations_inbox_external_key'
  ]) AS key_name
  WHERE NOT EXISTS (
    SELECT 1
    FROM pg_index
    WHERE indexrelid = to_regclass(quote_ident(key_name))
      AND indisvalid
      AND indisunique
  );

  IF broken IS NOT NULL THEN
    RAISE EXCEPTION 'Missing or invalid unique indexes: %', broken
      USING HINT = 'Run DROP INDEX CONCURRENTLY IF EXISTS on each, build it again with the statement in its own migration, then mark this migration as rolled back and deploy again.';
  END IF;
END
$$;
