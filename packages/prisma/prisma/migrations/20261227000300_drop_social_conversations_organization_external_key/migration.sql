-- Two brands of one organization can reply in the same thread (#13110).
-- "social_conversations_inbox_external_key" still shows it in the inbox only
-- once, and "social_conversations_brand_external_key" and
-- "social_conversations_unbranded_external_key" keep every other duplicate out.
-- PostgreSQL cut the index name to 63 characters when it was created, and this is it.
DROP INDEX CONCURRENTLY IF EXISTS "social_conversations_organizationId_platform_externalConversati";
