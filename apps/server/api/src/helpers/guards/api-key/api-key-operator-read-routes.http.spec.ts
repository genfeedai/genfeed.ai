/**
 * Reads made for platform operators and workspace owners or admins ask the
 * `admin` scope (#9200), which no self-service key can hold.
 */

import { AgentMemoriesController } from '@api/collections/agent-memories/controllers/agent-memories.controller';
import { ContentLearningAdminController } from '@api/collections/content-learning/controllers/content-learning-admin.controller';
import { FontFamiliesController } from '@api/collections/font-families/controllers/font-families.controller';
import { AdminGenerationReviewsController } from '@api/collections/ingredients/controllers/admin-generation-reviews.controller';
import { MembersController } from '@api/collections/members/controllers/members.controller';
import { OrganizationsMcpEnterpriseAuthController } from '@api/collections/organizations/controllers/organizations-mcp-enterprise-auth.controller';
import { OrganizationsSettingsController } from '@api/collections/organizations/controllers/organizations-settings.controller';
import { ReferralsController } from '@api/collections/referrals/controllers/referrals.controller';
import { SubscriptionsController } from '@api/collections/subscriptions/controllers/subscriptions.controller';
import { UsersController } from '@api/collections/users/controllers/users.controller';
import { UsersSignupNetworkController } from '@api/collections/users/controllers/users-signup-network.controller';
import { WorkflowExecutionsController } from '@api/collections/workflow-executions/controllers/workflow-executions.controller';
import { AnnouncementsController } from '@api/endpoints/admin/announcements/announcements.controller';
import { AdminCommunityController } from '@api/endpoints/admin/community/community.controller';
import { AdminCreditHoldsController } from '@api/endpoints/admin/credit-holds/credit-holds.controller';
import { AdminCustomerInstancesController } from '@api/endpoints/admin/customer-instances/admin-customer-instances.controller';
import { EconomicsController } from '@api/endpoints/admin/economics/economics.controller';
import { EventOrdersReportController } from '@api/endpoints/admin/event-orders/event-orders-report.controller';
import { FeaturedWorkflowsController } from '@api/endpoints/admin/featured-workflows/featured-workflows.controller';
import { HarnessActivationController } from '@api/endpoints/admin/harness/harness-activation.controller';
import { AdminModelDetailController } from '@api/endpoints/admin/model-pricing/model-detail.controller';
import { AdminModelPricingController } from '@api/endpoints/admin/model-pricing/model-pricing.controller';
import { OnboardingFunnelController } from '@api/endpoints/admin/onboarding-funnel/onboarding-funnel.controller';
import { AdminOperatorKeysController } from '@api/endpoints/admin/operator-keys/operator-keys.controller';
import { OrganizationAppsReportController } from '@api/endpoints/admin/organization-apps-report/organization-apps-report.controller';
import { AdminOrganizationBrandsController } from '@api/endpoints/admin/organization-brands/organization-brands.controller';
import { AdminOrganizationCreditsController } from '@api/endpoints/admin/organization-credits/organization-credits.controller';
import { AdminOrganizationMembersController } from '@api/endpoints/admin/organization-members/organization-members.controller';
import { OrganizationsReportController } from '@api/endpoints/admin/organizations-report/organizations-report.controller';
import { PlatformSettingsController } from '@api/endpoints/admin/platform-settings/platform-settings.controller';
import { PublishPipelineController } from '@api/endpoints/admin/publish-pipeline/publish-pipeline.controller';
import { SystemBrandController } from '@api/endpoints/admin/system-brand/system-brand.controller';
import { SystemEmailsController } from '@api/endpoints/admin/system-emails/system-emails.controller';
import { AdminSystemNotificationsController } from '@api/endpoints/admin/system-notifications/system-notifications.controller';
import { UnitEconomicsController } from '@api/endpoints/admin/unit-economics/unit-economics.controller';
import { WaitlistController } from '@api/endpoints/admin/waitlist/waitlist.controller';
import { WarmupAccountsController } from '@api/endpoints/admin/warmup-accounts/warmup-accounts.controller';
import { AnalyticsController } from '@api/endpoints/analytics/analytics.controller';
import { AnalyticsAdminController } from '@api/endpoints/analytics/analytics-admin.controller';
import { createScopeBoundaryApp } from '@api/helpers/guards/api-key/api-key-http-app.testing';
import { AiInfluencerController } from '@api/services/ai-influencer/ai-influencer.controller';
import { GoogleAdsController } from '@api/services/integrations/google-ads/controllers/google-ads.controller';
import { GoogleSearchConsoleController } from '@api/services/integrations/google-search-console/controllers/google-search-console.controller';
import {
  API_KEY_SCOPE_PRESETS,
  OPERATOR_API_KEY_KIND,
  PARTNER_API_KEY_KIND,
} from '@genfeedai/contracts/constants';

/** Reviewed for operator keys with `@McpOperatorAccess()`. */
const OPERATOR_KEY_ROUTES = [
  'GET /admin/organization-apps',
  'GET /admin/organizations/:organizationId/brands',
  'GET /admin/organizations/:organizationId/brands/:brandId',
  'GET /admin/organizations/:organizationId/credits/ledger',
  'GET /admin/organizations/:organizationId/credits/usage',
  'GET /admin/organizations/:organizationId/members',
  'GET /admin/organizations',
] as const;

const ROUTES = [
  ...OPERATOR_KEY_ROUTES,
  'GET /agent/memories/organization',
  'GET /admin/content-learning/accounts',
  'GET /admin/content-learning/datasets',
  'GET /admin/content-learning/runs',
  'GET /admin/content-learning/releases',
  'GET /admin/content-learning/prompt-slots',
  'GET /admin/content-learning/health',
  'GET /font-families/:fontFamilyId',
  'GET /ingredients/admin/generation-reviews',
  'GET /members/invitations',
  'GET /organizations/:organizationId/settings/mcp-enterprise-auth',
  'GET /organizations/:organizationId/settings/byok',
  'GET /organizations/:organizationId/settings/byok/:provider',
  'GET /referrals/admin/rewards',
  'GET /subscriptions',
  'GET /subscriptions/admin/billing',
  'GET /users/:userId/signup-network',
  'GET /users',
  'GET /users/:userId',
  'GET /workflow-executions/admin/failures',
  'GET /admin/announcements',
  'GET /admin/organizations/:organizationId/community',
  'GET /admin/organizations/:organizationId/credit-holds',
  'GET /admin/organizations/:organizationId/customer-instances',
  'GET /admin/economics/overview',
  'GET /admin/economics/revenue',
  'GET /admin/economics/costs',
  'GET /admin/economics/provider-balances',
  'GET /admin/economics/coverage',
  'GET /admin/event-orders',
  'GET /admin/featured-workflows',
  'GET /admin/harness/activation',
  'GET /admin/model-details/:id',
  'GET /admin/model-pricing',
  'GET /admin/model-pricing/usage',
  'GET /admin/onboarding-funnel',
  'GET /admin/onboarding-funnel/drafts',
  'GET /admin/operator-keys',
  'GET /admin/platform-settings',
  'GET /admin/platform-settings/brand-vision-models',
  'GET /admin/platform-settings/x-mention-accounts',
  'GET /admin/publish-pipeline',
  'GET /admin/system-brand',
  'GET /admin/system-emails/performance',
  'GET /admin/system-emails',
  'GET /admin/system-notifications',
  'GET /admin/unit-economics',
  'GET /admin/waitlist',
  'GET /admin/warmup-accounts',
  'GET /admin/warmup-accounts/:id/invitation',
  'GET /admin/warmup-accounts/:id',
  'GET /analytics',
  'GET /analytics/organizations/leaderboard',
  'GET /analytics/organizations',
  'GET /analytics/business',
  'GET /admin/ai-influencer/posts',
  'GET /services/google-ads/:credentialId/accounts',
  'GET /services/google-search-console/:credentialId/accounts',
] as const;

describe('API key scopes for operator and owner reads', () => {
  let boundary: Awaited<ReturnType<typeof createScopeBoundaryApp>>;

  /** The routes that did not give this key the expected answer. */
  const exceptions = async (
    routes: readonly string[],
    expected: 'allowed' | 'refused',
    key: Parameters<typeof boundary.ask>[1],
  ) => {
    const found: string[] = [];
    for (const route of routes) {
      const answer = await boundary.ask(route, key);
      if (answer !== expected) found.push(`${route}: ${answer}`);
    }
    return found;
  };

  beforeAll(async () => {
    boundary = await createScopeBoundaryApp([
      AdminCommunityController,
      AdminCreditHoldsController,
      AdminCustomerInstancesController,
      AdminGenerationReviewsController,
      AdminModelDetailController,
      AdminModelPricingController,
      AdminOperatorKeysController,
      AdminOrganizationBrandsController,
      AdminOrganizationCreditsController,
      AdminOrganizationMembersController,
      AdminSystemNotificationsController,
      AgentMemoriesController,
      AiInfluencerController,
      AnalyticsAdminController,
      AnalyticsController,
      AnnouncementsController,
      ContentLearningAdminController,
      EconomicsController,
      EventOrdersReportController,
      FeaturedWorkflowsController,
      FontFamiliesController,
      GoogleAdsController,
      GoogleSearchConsoleController,
      HarnessActivationController,
      MembersController,
      OnboardingFunnelController,
      OrganizationAppsReportController,
      OrganizationsMcpEnterpriseAuthController,
      OrganizationsReportController,
      OrganizationsSettingsController,
      PlatformSettingsController,
      PublishPipelineController,
      ReferralsController,
      SubscriptionsController,
      SystemBrandController,
      SystemEmailsController,
      UnitEconomicsController,
      UsersController,
      UsersSignupNetworkController,
      WaitlistController,
      WarmupAccountsController,
      WorkflowExecutionsController,
    ]);
  });

  // Cloud mode: self-host would let a loopback request through without a key.
  beforeEach(() => {
    vi.stubEnv('GENFEED_CLOUD', '1');
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  afterAll(() => boundary.close());

  it('refuses a key with every self-service scope at the scope check', async () => {
    expect(
      await exceptions(ROUTES, 'refused', {
        scopes: API_KEY_SCOPE_PRESETS.full,
      }),
    ).toEqual([]);
  });

  it('refuses a partner key', async () => {
    expect(
      await exceptions(ROUTES, 'refused', {
        metadata: { kind: PARTNER_API_KEY_KIND },
        scopes: ['images:create', 'brands:write'],
      }),
    ).toEqual([]);
  });

  it('leaves an admin key to the guards of each route', async () => {
    expect(await exceptions(ROUTES, 'allowed', { scopes: ['admin'] })).toEqual(
      [],
    );
  });

  it('keeps the reviewed routes open to an operator key', async () => {
    expect(
      await exceptions(OPERATOR_KEY_ROUTES, 'allowed', {
        metadata: { kind: OPERATOR_API_KEY_KIND },
        scopes: ['admin'],
      }),
    ).toEqual([]);
  });
});
