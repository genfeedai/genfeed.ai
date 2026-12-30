-- Findings of the September skill migration (#8236). No model and no query uses
-- the table. The guard stops the migration if the table holds rows.
-- genfeed-contract-after: v0.3.43
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM "skill_migration_findings") THEN
    RAISE EXCEPTION 'Refusing to drop "skill_migration_findings": it still holds rows';
  END IF;
END $$;
DROP TABLE "skill_migration_findings";
