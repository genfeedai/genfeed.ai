-- Validate the organization-scoped foreign keys added NOT VALID by
-- 20261128030200, 20261128040100, 20261129130100 and 20261129140000 (post media
-- links, persona and article links, credential links).
--
-- A read-only production check, run on 2026-11-29 after the keys were merged,
-- found no row that breaks any of them: no cross-organization post media link,
-- no persona or article link across organizations, and no credential link across
-- organizations in any of the 30 credential tables. Every new write has been
-- checked by the key since it was added, so the count cannot have grown.
--
-- VALIDATE CONSTRAINT takes SHARE UPDATE EXCLUSIVE on the table: reads and writes
-- continue, only schema changes wait.

ALTER TABLE "account_analytics_snapshots" VALIDATE CONSTRAINT "account_analytics_snapshots_credential_org_fkey";
ALTER TABLE "ad_bulk_upload_jobs" VALIDATE CONSTRAINT "ad_bulk_upload_jobs_credential_org_fkey";
ALTER TABLE "ad_performance" VALIDATE CONSTRAINT "ad_performance_credential_org_fkey";
ALTER TABLE "ad_watched_advertisers" VALIDATE CONSTRAINT "ad_watched_advertisers_credential_org_fkey";
ALTER TABLE "article_analytics" VALIDATE CONSTRAINT "article_analytics_articleId_organizationId_fkey";
ALTER TABLE "article_unlocks" VALIDATE CONSTRAINT "article_unlocks_articleId_organizationId_fkey";
ALTER TABLE "campaign_paid_activations" VALIDATE CONSTRAINT "campaign_paid_activations_credential_org_fkey";
ALTER TABLE "content_learning_accounts" VALIDATE CONSTRAINT "content_learning_accounts_credential_org_fkey";
ALTER TABLE "content_learning_baselines" VALIDATE CONSTRAINT "content_learning_baselines_credential_org_fkey";
ALTER TABLE "content_learning_checkpoints" VALIDATE CONSTRAINT "content_learning_checkpoints_credential_org_fkey";
ALTER TABLE "content_learning_consents" VALIDATE CONSTRAINT "content_learning_consents_credential_org_fkey";
ALTER TABLE "content_learning_decisions" VALIDATE CONSTRAINT "content_learning_decisions_credential_org_fkey";
ALTER TABLE "content_learning_enrollments" VALIDATE CONSTRAINT "content_learning_enrollments_credential_org_fkey";
ALTER TABLE "content_learning_experiment_events" VALIDATE CONSTRAINT "content_learning_experiment_events_credential_org_fkey";
ALTER TABLE "content_learning_experiments" VALIDATE CONSTRAINT "content_learning_experiments_credential_org_fkey";
ALTER TABLE "content_learning_operations" VALIDATE CONSTRAINT "content_learning_operations_credential_org_fkey";
ALTER TABLE "content_learning_opportunities" VALIDATE CONSTRAINT "content_learning_opportunities_credential_org_fkey";
ALTER TABLE "content_learning_policy_versions" VALIDATE CONSTRAINT "content_learning_policy_versions_credential_org_fkey";
ALTER TABLE "content_learning_rewards" VALIDATE CONSTRAINT "content_learning_rewards_credential_org_fkey";
ALTER TABLE "content_learning_scope_states" VALIDATE CONSTRAINT "content_learning_scope_states_credential_org_fkey";
ALTER TABLE "ingredients" VALIDATE CONSTRAINT "ingredients_personaId_organizationId_fkey";
ALTER TABLE "monitored_accounts" VALIDATE CONSTRAINT "monitored_accounts_credential_org_fkey";
ALTER TABLE "outreach_campaigns" VALIDATE CONSTRAINT "outreach_campaigns_credential_org_fkey";
ALTER TABLE "persona_references" VALIDATE CONSTRAINT "persona_references_personaId_organizationId_fkey";
ALTER TABLE "post_analytics" VALIDATE CONSTRAINT "post_analytics_credential_org_fkey";
ALTER TABLE "post_ingredients" VALIDATE CONSTRAINT "post_ingredients_ingredientId_organizationId_fkey";
ALTER TABLE "post_ingredients" VALIDATE CONSTRAINT "post_ingredients_postId_organizationId_fkey";
ALTER TABLE "posting_cadences" VALIDATE CONSTRAINT "posting_cadences_credential_org_fkey";
ALTER TABLE "posts" VALIDATE CONSTRAINT "posts_credential_org_fkey";
ALTER TABLE "posts" VALIDATE CONSTRAINT "posts_entityArticleId_organizationId_fkey";
ALTER TABLE "posts" VALIDATE CONSTRAINT "posts_personaId_organizationId_fkey";
ALTER TABLE "prompts" VALIDATE CONSTRAINT "prompts_articleId_organizationId_fkey";
ALTER TABLE "saved_ads" VALIDATE CONSTRAINT "saved_ads_credential_org_fkey";
ALTER TABLE "slot_reservations" VALIDATE CONSTRAINT "slot_reservations_credential_org_fkey";
ALTER TABLE "social_conversations" VALIDATE CONSTRAINT "social_conversations_credential_org_fkey";
ALTER TABLE "social_messages" VALIDATE CONSTRAINT "social_messages_credential_org_fkey";
ALTER TABLE "social_sources" VALIDATE CONSTRAINT "social_sources_credential_org_fkey";
ALTER TABLE "social_warmup_enrollments" VALIDATE CONSTRAINT "social_warmup_enrollments_credential_org_fkey";
ALTER TABLE "source_post_native_actions" VALIDATE CONSTRAINT "source_post_native_actions_credential_org_fkey";
ALTER TABLE "trainings" VALIDATE CONSTRAINT "trainings_personaId_organizationId_fkey";
