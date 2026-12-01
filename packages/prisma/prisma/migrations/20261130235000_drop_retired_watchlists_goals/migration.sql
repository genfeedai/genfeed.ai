-- The watchlists and goals tables belong to features that were removed from the
-- application and from schema.prisma (no model, no query). v0.3.10 does not
-- reference either table. The guard aborts the migration if a table holds rows,
-- so a database that wrote to them after the removal is never dropped silently.
-- genfeed-contract-after: v0.3.10
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "watchlists") THEN
    RAISE EXCEPTION 'Refusing to drop "watchlists": it still holds rows';
  END IF;
END
$$;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "goals") THEN
    RAISE EXCEPTION 'Refusing to drop "goals": it still holds rows';
  END IF;
END
$$;

DROP TABLE "watchlists";
DROP TABLE "goals";
