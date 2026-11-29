-- A row names only a credential of its own organization. Each foreign key below
-- now includes the organization column the row already carries, so the database
-- refuses a link across organizations, whatever code wrote it.
--
-- ON DELETE stays RESTRICT (SET NULL would also null the organization column).
-- Credentials are soft-deleted (`isDeleted`); no code path hard-deletes them.
--
-- A credential without an organization (the column is nullable) can no longer be
-- the target of a child row. Production holds none.
--
-- Added NOT VALID: enforced for every new write at once, without scanning the
-- live tables under a strong lock. A later migration validates existing rows.
--
-- DEFERRABLE INITIALLY IMMEDIATE, like the other organization-scoped keys
-- (20261011120000_defer_org_scoped_foreign_keys): a brand relocation moves
-- related rows in one transaction and checks at commit.

ALTER TABLE "social_warmup_enrollments" DROP CONSTRAINT IF EXISTS "social_warmup_enrollments_credentialId_fkey";
ALTER TABLE "social_warmup_enrollments"
  ADD CONSTRAINT "social_warmup_enrollments_credential_org_fkey"
    FOREIGN KEY ("credentialId", "organizationId")
    REFERENCES "credentials" ("id", "organizationId")
    ON DELETE RESTRICT ON UPDATE CASCADE
    DEFERRABLE INITIALLY IMMEDIATE
    NOT VALID;

ALTER TABLE "posts" DROP CONSTRAINT IF EXISTS "posts_credentialId_fkey";
ALTER TABLE "posts"
  ADD CONSTRAINT "posts_credential_org_fkey"
    FOREIGN KEY ("credentialId", "organizationId")
    REFERENCES "credentials" ("id", "organizationId")
    ON DELETE RESTRICT ON UPDATE CASCADE
    DEFERRABLE INITIALLY IMMEDIATE
    NOT VALID;

ALTER TABLE "campaign_paid_activations" DROP CONSTRAINT IF EXISTS "campaign_paid_activations_credentialId_fkey";
ALTER TABLE "campaign_paid_activations"
  ADD CONSTRAINT "campaign_paid_activations_credential_org_fkey"
    FOREIGN KEY ("credentialId", "organizationId")
    REFERENCES "credentials" ("id", "organizationId")
    ON DELETE RESTRICT ON UPDATE CASCADE
    DEFERRABLE INITIALLY IMMEDIATE
    NOT VALID;

ALTER TABLE "posting_cadences" DROP CONSTRAINT IF EXISTS "posting_cadences_credentialId_fkey";
ALTER TABLE "posting_cadences"
  ADD CONSTRAINT "posting_cadences_credential_org_fkey"
    FOREIGN KEY ("credentialId", "organizationId")
    REFERENCES "credentials" ("id", "organizationId")
    ON DELETE RESTRICT ON UPDATE CASCADE
    DEFERRABLE INITIALLY IMMEDIATE
    NOT VALID;

ALTER TABLE "slot_reservations" DROP CONSTRAINT IF EXISTS "slot_reservations_credentialId_fkey";
ALTER TABLE "slot_reservations"
  ADD CONSTRAINT "slot_reservations_credential_org_fkey"
    FOREIGN KEY ("credentialId", "organizationId")
    REFERENCES "credentials" ("id", "organizationId")
    ON DELETE RESTRICT ON UPDATE CASCADE
    DEFERRABLE INITIALLY IMMEDIATE
    NOT VALID;

ALTER TABLE "post_analytics" DROP CONSTRAINT IF EXISTS "post_analytics_credentialId_fkey";
ALTER TABLE "post_analytics"
  ADD CONSTRAINT "post_analytics_credential_org_fkey"
    FOREIGN KEY ("credentialId", "organizationId")
    REFERENCES "credentials" ("id", "organizationId")
    ON DELETE RESTRICT ON UPDATE CASCADE
    DEFERRABLE INITIALLY IMMEDIATE
    NOT VALID;

ALTER TABLE "account_analytics_snapshots" DROP CONSTRAINT IF EXISTS "account_analytics_snapshots_credentialId_fkey";
ALTER TABLE "account_analytics_snapshots"
  ADD CONSTRAINT "account_analytics_snapshots_credential_org_fkey"
    FOREIGN KEY ("credentialId", "organizationId")
    REFERENCES "credentials" ("id", "organizationId")
    ON DELETE RESTRICT ON UPDATE CASCADE
    DEFERRABLE INITIALLY IMMEDIATE
    NOT VALID;

ALTER TABLE "social_conversations" DROP CONSTRAINT IF EXISTS "social_conversations_credentialId_fkey";
ALTER TABLE "social_conversations"
  ADD CONSTRAINT "social_conversations_credential_org_fkey"
    FOREIGN KEY ("credentialId", "organizationId")
    REFERENCES "credentials" ("id", "organizationId")
    ON DELETE RESTRICT ON UPDATE CASCADE
    DEFERRABLE INITIALLY IMMEDIATE
    NOT VALID;

ALTER TABLE "social_messages" DROP CONSTRAINT IF EXISTS "social_messages_credentialId_fkey";
ALTER TABLE "social_messages"
  ADD CONSTRAINT "social_messages_credential_org_fkey"
    FOREIGN KEY ("credentialId", "organizationId")
    REFERENCES "credentials" ("id", "organizationId")
    ON DELETE RESTRICT ON UPDATE CASCADE
    DEFERRABLE INITIALLY IMMEDIATE
    NOT VALID;

ALTER TABLE "monitored_accounts" DROP CONSTRAINT IF EXISTS "monitored_accounts_credentialId_fkey";
ALTER TABLE "monitored_accounts"
  ADD CONSTRAINT "monitored_accounts_credential_org_fkey"
    FOREIGN KEY ("credentialId", "organizationId")
    REFERENCES "credentials" ("id", "organizationId")
    ON DELETE RESTRICT ON UPDATE CASCADE
    DEFERRABLE INITIALLY IMMEDIATE
    NOT VALID;

ALTER TABLE "social_sources" DROP CONSTRAINT IF EXISTS "social_sources_credentialId_fkey";
ALTER TABLE "social_sources"
  ADD CONSTRAINT "social_sources_credential_org_fkey"
    FOREIGN KEY ("credentialId", "organizationId")
    REFERENCES "credentials" ("id", "organizationId")
    ON DELETE RESTRICT ON UPDATE CASCADE
    DEFERRABLE INITIALLY IMMEDIATE
    NOT VALID;

ALTER TABLE "ad_bulk_upload_jobs" DROP CONSTRAINT IF EXISTS "ad_bulk_upload_jobs_credentialId_fkey";
ALTER TABLE "ad_bulk_upload_jobs"
  ADD CONSTRAINT "ad_bulk_upload_jobs_credential_org_fkey"
    FOREIGN KEY ("credentialId", "organizationId")
    REFERENCES "credentials" ("id", "organizationId")
    ON DELETE RESTRICT ON UPDATE CASCADE
    DEFERRABLE INITIALLY IMMEDIATE
    NOT VALID;

ALTER TABLE "ad_performance" DROP CONSTRAINT IF EXISTS "ad_performance_credentialId_fkey";
ALTER TABLE "ad_performance"
  ADD CONSTRAINT "ad_performance_credential_org_fkey"
    FOREIGN KEY ("credentialId", "organizationId")
    REFERENCES "credentials" ("id", "organizationId")
    ON DELETE RESTRICT ON UPDATE CASCADE
    DEFERRABLE INITIALLY IMMEDIATE
    NOT VALID;

ALTER TABLE "ad_watched_advertisers" DROP CONSTRAINT IF EXISTS "ad_watched_advertisers_credentialId_fkey";
ALTER TABLE "ad_watched_advertisers"
  ADD CONSTRAINT "ad_watched_advertisers_credential_org_fkey"
    FOREIGN KEY ("credentialId", "organizationId")
    REFERENCES "credentials" ("id", "organizationId")
    ON DELETE RESTRICT ON UPDATE CASCADE
    DEFERRABLE INITIALLY IMMEDIATE
    NOT VALID;

ALTER TABLE "outreach_campaigns" DROP CONSTRAINT IF EXISTS "outreach_campaigns_credentialId_fkey";
ALTER TABLE "outreach_campaigns"
  ADD CONSTRAINT "outreach_campaigns_credential_org_fkey"
    FOREIGN KEY ("credentialId", "organizationId")
    REFERENCES "credentials" ("id", "organizationId")
    ON DELETE RESTRICT ON UPDATE CASCADE
    DEFERRABLE INITIALLY IMMEDIATE
    NOT VALID;

ALTER TABLE "content_learning_accounts" DROP CONSTRAINT IF EXISTS "content_learning_accounts_credentialId_fkey";
ALTER TABLE "content_learning_accounts"
  ADD CONSTRAINT "content_learning_accounts_credential_org_fkey"
    FOREIGN KEY ("credentialId", "organizationId")
    REFERENCES "credentials" ("id", "organizationId")
    ON DELETE RESTRICT ON UPDATE CASCADE
    DEFERRABLE INITIALLY IMMEDIATE
    NOT VALID;

ALTER TABLE "content_learning_consents" DROP CONSTRAINT IF EXISTS "content_learning_consents_credentialId_fkey";
ALTER TABLE "content_learning_consents"
  ADD CONSTRAINT "content_learning_consents_credential_org_fkey"
    FOREIGN KEY ("credentialId", "organizationId")
    REFERENCES "credentials" ("id", "organizationId")
    ON DELETE RESTRICT ON UPDATE CASCADE
    DEFERRABLE INITIALLY IMMEDIATE
    NOT VALID;

ALTER TABLE "content_learning_decisions" DROP CONSTRAINT IF EXISTS "content_learning_decisions_credentialId_fkey";
ALTER TABLE "content_learning_decisions"
  ADD CONSTRAINT "content_learning_decisions_credential_org_fkey"
    FOREIGN KEY ("credentialId", "organizationId")
    REFERENCES "credentials" ("id", "organizationId")
    ON DELETE RESTRICT ON UPDATE CASCADE
    DEFERRABLE INITIALLY IMMEDIATE
    NOT VALID;

ALTER TABLE "content_learning_checkpoints" DROP CONSTRAINT IF EXISTS "content_learning_checkpoints_credentialId_fkey";
ALTER TABLE "content_learning_checkpoints"
  ADD CONSTRAINT "content_learning_checkpoints_credential_org_fkey"
    FOREIGN KEY ("credentialId", "organizationId")
    REFERENCES "credentials" ("id", "organizationId")
    ON DELETE RESTRICT ON UPDATE CASCADE
    DEFERRABLE INITIALLY IMMEDIATE
    NOT VALID;

ALTER TABLE "content_learning_baselines" DROP CONSTRAINT IF EXISTS "content_learning_baselines_credentialId_fkey";
ALTER TABLE "content_learning_baselines"
  ADD CONSTRAINT "content_learning_baselines_credential_org_fkey"
    FOREIGN KEY ("credentialId", "organizationId")
    REFERENCES "credentials" ("id", "organizationId")
    ON DELETE RESTRICT ON UPDATE CASCADE
    DEFERRABLE INITIALLY IMMEDIATE
    NOT VALID;

ALTER TABLE "content_learning_rewards" DROP CONSTRAINT IF EXISTS "content_learning_rewards_credentialId_fkey";
ALTER TABLE "content_learning_rewards"
  ADD CONSTRAINT "content_learning_rewards_credential_org_fkey"
    FOREIGN KEY ("credentialId", "organizationId")
    REFERENCES "credentials" ("id", "organizationId")
    ON DELETE RESTRICT ON UPDATE CASCADE
    DEFERRABLE INITIALLY IMMEDIATE
    NOT VALID;

ALTER TABLE "content_learning_policy_versions" DROP CONSTRAINT IF EXISTS "content_learning_policy_versions_credentialId_fkey";
ALTER TABLE "content_learning_policy_versions"
  ADD CONSTRAINT "content_learning_policy_versions_credential_org_fkey"
    FOREIGN KEY ("credentialId", "organizationId")
    REFERENCES "credentials" ("id", "organizationId")
    ON DELETE RESTRICT ON UPDATE CASCADE
    DEFERRABLE INITIALLY IMMEDIATE
    NOT VALID;

ALTER TABLE "content_learning_experiments" DROP CONSTRAINT IF EXISTS "content_learning_experiments_credentialId_fkey";
ALTER TABLE "content_learning_experiments"
  ADD CONSTRAINT "content_learning_experiments_credential_org_fkey"
    FOREIGN KEY ("credentialId", "organizationId")
    REFERENCES "credentials" ("id", "organizationId")
    ON DELETE RESTRICT ON UPDATE CASCADE
    DEFERRABLE INITIALLY IMMEDIATE
    NOT VALID;

ALTER TABLE "content_learning_enrollments" DROP CONSTRAINT IF EXISTS "content_learning_enrollments_credentialId_fkey";
ALTER TABLE "content_learning_enrollments"
  ADD CONSTRAINT "content_learning_enrollments_credential_org_fkey"
    FOREIGN KEY ("credentialId", "organizationId")
    REFERENCES "credentials" ("id", "organizationId")
    ON DELETE RESTRICT ON UPDATE CASCADE
    DEFERRABLE INITIALLY IMMEDIATE
    NOT VALID;

ALTER TABLE "content_learning_opportunities" DROP CONSTRAINT IF EXISTS "content_learning_opportunities_credentialId_fkey";
ALTER TABLE "content_learning_opportunities"
  ADD CONSTRAINT "content_learning_opportunities_credential_org_fkey"
    FOREIGN KEY ("credentialId", "organizationId")
    REFERENCES "credentials" ("id", "organizationId")
    ON DELETE RESTRICT ON UPDATE CASCADE
    DEFERRABLE INITIALLY IMMEDIATE
    NOT VALID;

ALTER TABLE "content_learning_experiment_events" DROP CONSTRAINT IF EXISTS "content_learning_experiment_events_credentialId_fkey";
ALTER TABLE "content_learning_experiment_events"
  ADD CONSTRAINT "content_learning_experiment_events_credential_org_fkey"
    FOREIGN KEY ("credentialId", "organizationId")
    REFERENCES "credentials" ("id", "organizationId")
    ON DELETE RESTRICT ON UPDATE CASCADE
    DEFERRABLE INITIALLY IMMEDIATE
    NOT VALID;

ALTER TABLE "content_learning_scope_states" DROP CONSTRAINT IF EXISTS "content_learning_scope_states_credentialId_fkey";
ALTER TABLE "content_learning_scope_states"
  ADD CONSTRAINT "content_learning_scope_states_credential_org_fkey"
    FOREIGN KEY ("credentialId", "organizationId")
    REFERENCES "credentials" ("id", "organizationId")
    ON DELETE RESTRICT ON UPDATE CASCADE
    DEFERRABLE INITIALLY IMMEDIATE
    NOT VALID;

ALTER TABLE "source_post_native_actions" DROP CONSTRAINT IF EXISTS "source_post_native_actions_credential_fkey";
ALTER TABLE "source_post_native_actions"
  ADD CONSTRAINT "source_post_native_actions_credential_org_fkey"
    FOREIGN KEY ("credentialId", "organizationId")
    REFERENCES "credentials" ("id", "organizationId")
    ON DELETE RESTRICT ON UPDATE CASCADE
    DEFERRABLE INITIALLY IMMEDIATE
    NOT VALID;
