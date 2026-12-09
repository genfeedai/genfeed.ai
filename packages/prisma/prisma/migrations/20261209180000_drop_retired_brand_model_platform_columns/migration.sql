-- Drop three retired columns already removed from schema.prisma in earlier
-- published releases:
-- - brands."isSocialHistoryImportEnabled" (#5495; removed from schema in v0.2.8 via #6884)
-- - models."succeededBy" (#10281; removed from schema in v0.3.2 via #10280)
-- - platform_settings."isAgentTokenStreamingEnabled" (#10084; removed from schema in v0.3.9 via #11530)
-- All three are absent from v0.3.16 and no code reads or writes them.
-- genfeed-contract-after: v0.3.16
ALTER TABLE "brands" DROP COLUMN IF EXISTS "isSocialHistoryImportEnabled";
ALTER TABLE "models" DROP COLUMN IF EXISTS "succeededBy";
ALTER TABLE "platform_settings" DROP COLUMN IF EXISTS "isAgentTokenStreamingEnabled";
