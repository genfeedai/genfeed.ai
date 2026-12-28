-- One comment can be outbound for one brand and inbound for another of the same
-- organization (#13110). "social_messages_inbound_external_key" still lets it
-- be received only once, and "social_messages_brand_external_key" and
-- "social_messages_unbranded_external_key" keep every other duplicate out.
-- The previous release only relies on the key to reject duplicates, never by name.
DROP INDEX CONCURRENTLY IF EXISTS "social_messages_organizationId_platform_externalMessageId_key";
