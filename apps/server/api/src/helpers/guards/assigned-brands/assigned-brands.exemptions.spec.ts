/**
 * The closed list of signed-in routes that do not follow the brand limit, by
 * reason. A route added here answers a member of any brand, or of none, so it
 * has to check the person or their role itself and return nothing of a brand.
 * Every other route is limited without a mark; public routes are not listed.
 */

import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import type { BrandLimitExemption } from '@api/helpers/decorators/scopes/without-brand-limit.decorator';

const SOURCE_ROOT = join(__dirname, '../../..');
const CONTROLLER_SUFFIX = '.controller.ts';

type ExemptRoutes = Record<string, 'every route' | string[]>;

const EXEMPT: Record<BrandLimitExemption, ExemptRoutes> = {
  'own-account': {
    'agent-auth/controllers/agent-auth': [
      'payment',
      'complete',
      'completeSignup',
    ],
    'auth/controllers/auth-bootstrap': 'every route',
    'auth/controllers/auth-desktop': ['signOut', 'authorize', 'status'],
    'auth/controllers/auth-devices': ['list', 'signOut', 'signOutOthers'],
    'auth/controllers/auth-phone': ['create', 'status', 'confirm', 'cancel'],
    'auth/controllers/auth-whoami': 'every route',
    'collections/agent-memories/controllers/agent-memories': [
      'listPersonal',
      'archivePersonal',
    ],
    'collections/agent-threads/controllers/agent-devices': 'every route',
    'collections/api-keys/controllers/api-keys': 'every route',
    'collections/creator-payments/controllers/creator-article-access':
      'every route',
    'collections/creator-payments/controllers/creator-subscriptions': [
      'listMine',
      'getOffer',
      'subscribe',
      'setCancelAtPeriodEnd',
    ],
    'collections/creator-payments/controllers/creator-tips': 'every route',
    'collections/members/controllers/member-apps': 'every route',
    'collections/members/controllers/seat-retention': 'every route',
    'collections/newsletter-subscribers/controllers/account-newsletter-subscribe':
      'every route',
    'collections/organizations/controllers/organizations-operations':
      'every route',
    'collections/organizations/controllers/organizations': 'every route',
    'collections/referrals/controllers/referrals': [
      'getMine',
      'listMine',
      'claim',
    ],
    'collections/streaks/controllers/streaks': 'every route',
    'collections/users/controllers/users-notification-inbox': 'every route',
    'collections/users/controllers/users-notification-preferences':
      'every route',
    'collections/users/controllers/users-relationships': 'every route',
    'collections/users/controllers/users': 'every route',
    'oauth/controllers/oauth-authorize': ['decide'],
    'services/bot-account-links/bot-account-links': [
      'list',
      'start',
      'status',
      'confirm',
      'claimApprovedAccount',
      'unlink',
    ],
    'services/notifications/agent-wake/agent-wake': 'every route',
    'services/notifications/push-devices/push-devices': 'every route',
  },
  'own-conversation': {
    'collections/agent-threads/controllers/agent-local-turns': 'every route',
    'collections/agent-threads/controllers/agent-master-thread': 'every route',
    'collections/agent-threads/controllers/agent-permission-requests':
      'every route',
    'collections/agent-threads/controllers/agent-remote-messages':
      'every route',
    'collections/agent-threads/controllers/agent-runs': 'every route',
    'collections/agent-threads/controllers/agent-thread-shares': 'every route',
    'collections/agent-threads/controllers/agent-thread-turns': 'every route',
    'collections/agent-threads/controllers/agent-threads': 'every route',
    'collections/agent-transfers/controllers/agent-transfers': 'every route',
    'collections/workflow-executions/controllers/agent-run-cancel':
      'every route',
    'services/agent-orchestrator/agent-orchestrator': [
      'createTurn',
      'createThreadTurn',
      'createTurnStream',
      'createThreadTurnStream',
      'getCredits',
    ],
    // `AgentToolExecutorService` holds every tool call to the member's brands,
    // and the content check only reads the text a tool already returned.
    'services/agent-orchestrator/agent-tools': 'every route',
    'services/agent-threading/controllers/agent-thread-runtime': [
      'getSnapshot',
      'listEvents',
      'respondToInputRequest',
      'branchThread',
    ],
    // Only the caller's own run, in a thread their key's brands reach.
    'services/agent-threading/controllers/agent-turn-reply': 'every route',
  },
  'organization-directory': {
    'collections/members/controllers/members': 'every route',
    'collections/members/controllers/team-mentions': 'every route',
    'collections/organizations/controllers/organizations-integrations':
      'every route',
    'collections/organizations/controllers/organizations-members':
      'every route',
    'services/integrations/openai-llm/controllers/openai-oauth': 'every route',
  },
  'app-shell': {
    'collections/credits/controllers/credits': [
      'getTopbarBalances',
      'getLastPurchaseBaseline',
    ],
    'collections/organizations/controllers/organizations-settings': [
      'getSettings',
      'findOneSubscription',
    ],
  },
  'brand-setup': {
    'collections/brands/controllers/brands-setup': ['previewWebsite'],
    'collections/brands/controllers/brands': ['create', 'findAll'],
    'endpoints/onboarding/onboarding': [
      'getStatus',
      'getInstallReadiness',
      'checkPrefixAvailable',
      'setPrefix',
    ],
  },
  'shared-catalog': {
    'collections/brands/controllers/brands': ['getStrategyTemplates'],
    'collections/editor-projects/remotion-compositions': ['catalog'],
    'collections/elements/blacklists/controllers/blacklists': 'every route',
    'collections/elements/camera-movements/controllers/camera-movements':
      'every route',
    'collections/elements/cameras/controllers/cameras': 'every route',
    'collections/elements/elements': 'every route',
    'collections/elements/lenses/controllers/lenses': 'every route',
    'collections/elements/lightings/controllers/lightings': 'every route',
    'collections/elements/moods/controllers/moods': 'every route',
    'collections/elements/scenes/controllers/scenes': 'every route',
    'collections/elements/sounds/controllers/sounds': 'every route',
    'collections/elements/styles/controllers/styles': 'every route',
    'collections/font-families/controllers/font-families': 'every route',
    'collections/models/controllers/models': 'every route',
    'collections/models/controllers/retired-models': 'every route',
    'collections/outlier-library/controllers/outlier-library': 'every route',
    'collections/roles/controllers/roles': 'every route',
    'collections/schedules/controllers/schedules': [
      'listChannelCapabilities',
      'getChannelCapability',
    ],
    'collections/workflows/controllers/workflow-marketplace': [
      'getTemplates',
      'getTemplateSummaries',
      'getTemplateSummary',
      'getFeatured',
      'getMarketplace',
    ],
    'skills-pro/controllers/skill-registry': ['getRegistry'],
  },
  billing: {
    'collections/billing-accounts/controllers/billing-accounts': [
      'getCurrent',
      'linkOrganization',
      'detachOrganization',
      'grantRole',
      'revokeRole',
    ],
    'collections/subscriptions/controllers/subscriptions': [
      'changePlan',
      'previewChange',
    ],
    'services/integrations/stripe/controllers/stripe': [
      'createCheckoutSession',
      'createCreditsCheckoutSession',
      'getBillingPortalUrl',
    ],
    'services/integrations/stripe/controllers/user-stripe': 'every route',
  },
  receipt: {
    'skills-pro/controllers/skill-download': ['verifyReceipt', 'downloadSkill'],
  },
  'platform-operator': {
    'endpoints/admin/broken-videos/broken-videos': 'every route',
    'endpoints/admin/event-orders/event-orders-report': 'every route',
    'endpoints/admin/organization-apps-report/organization-apps-report':
      'every route',
    'endpoints/admin/organization-brands/organization-brand-os': 'every route',
    'endpoints/admin/organization-brands/organization-brands': 'every route',
    'endpoints/admin/organization-credits/organization-credits': 'every route',
    'endpoints/admin/organization-members/organization-members': 'every route',
    'endpoints/admin/organizations-report/organizations-report': 'every route',
  },
  'no-record': {
    'collections/outreach-campaigns/controllers/outreach-campaign-targets': [
      'parseUrlEndpoint',
    ],
    'collections/posts/controllers/operations/posts-link-preview':
      'every route',
    'endpoints/system/system': ['getLatestRelease'],
    'queues/core/queue-diagnostics': 'every route',
  },
  'activity-feed': {
    'collections/activities/controllers/activities': 'every route',
  },
};

/** The class or method each mark sits on. */
const MARK =
  /@WithoutBrandLimit\('([a-z-]+)'\)[\s\S]*?(?:^export class (\w+)|^ {2}(?:async )?(\w+)\()/gm;

const controllerFiles = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return controllerFiles(path);
    return entry.name.endsWith(CONTROLLER_SUFFIX) ? [path] : [];
  });

function readExemptRoutes(): Record<string, ExemptRoutes> {
  const exempt: Record<string, ExemptRoutes> = {};
  for (const path of controllerFiles(SOURCE_ROOT)) {
    const controller = relative(SOURCE_ROOT, path).slice(
      0,
      -CONTROLLER_SUFFIX.length,
    );
    const source = readFileSync(path, 'utf8');
    for (const [, reason, className, method] of source.matchAll(MARK)) {
      exempt[reason] ??= {};
      const routes = exempt[reason];
      const named = routes[controller];
      routes[controller] = className
        ? 'every route'
        : [...(Array.isArray(named) ? named : []), method];
    }
  }
  return exempt;
}

describe('routes without the brand limit', () => {
  it('are exactly the listed ones', () => {
    expect(readExemptRoutes()).toEqual(EXEMPT);
  });

  it('include every route opened to platform operators, who are no member there', () => {
    const exempt = new Set(
      Object.values(readExemptRoutes()).flatMap((routes) =>
        Object.keys(routes),
      ),
    );
    const opened = controllerFiles(SOURCE_ROOT)
      .filter((path) =>
        /^ *@McpOperatorAccess\(\)/m.test(readFileSync(path, 'utf8')),
      )
      .map((path) =>
        relative(SOURCE_ROOT, path).slice(0, -CONTROLLER_SUFFIX.length),
      );

    expect(opened).not.toHaveLength(0);
    expect(opened.filter((controller) => !exempt.has(controller))).toEqual([]);
  });
});
