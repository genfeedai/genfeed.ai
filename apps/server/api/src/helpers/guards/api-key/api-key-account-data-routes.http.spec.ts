/**
 * Which keys reach the routes that hold account data or change an
 * organization's setup (#9200). Requests go through the real guard, so a route
 * inherited from a base controller is asked the way a client asks it.
 */

import { AdWatchedAdvertisersController } from '@api/collections/ad-watched-advertisers/controllers/ad-watched-advertisers.controller';
import { AgentCampaignsController } from '@api/collections/agent-campaigns/controllers/agent-campaigns.controller';
import { AgentMemoriesController } from '@api/collections/agent-memories/controllers/agent-memories.controller';
import { AgentStrategiesController } from '@api/collections/agent-strategies/controllers/agent-strategies.controller';
import { AgentThreadSharesController } from '@api/collections/agent-threads/controllers/agent-thread-shares.controller';
import { AgentTransfersController } from '@api/collections/agent-transfers/controllers/agent-transfers.controller';
import { BotActivitiesController } from '@api/collections/bot-activities/controllers/bot-activities.controller';
import { BotsController } from '@api/collections/bots/controllers/bots.controller';
import { ElementsBlacklistsController } from '@api/collections/elements/blacklists/controllers/blacklists.controller';
import { ElementsCameraMovementsController } from '@api/collections/elements/camera-movements/controllers/camera-movements.controller';
import { ElementsCamerasController } from '@api/collections/elements/cameras/controllers/cameras.controller';
import { ElementsLensesController } from '@api/collections/elements/lenses/controllers/lenses.controller';
import { ElementsLightingsController } from '@api/collections/elements/lightings/controllers/lightings.controller';
import { ElementsMoodsController } from '@api/collections/elements/moods/controllers/moods.controller';
import { ElementsSoundsController } from '@api/collections/elements/sounds/controllers/sounds.controller';
import { ElementsStylesController } from '@api/collections/elements/styles/controllers/styles.controller';
import { EvaluationsController } from '@api/collections/evaluations/controllers/evaluations.controller';
import { FoldersController } from '@api/collections/folders/controllers/folders.controller';
import { FontFamiliesController } from '@api/collections/font-families/controllers/font-families.controller';
import { LinksController } from '@api/collections/links/controllers/links.controller';
import { MembersController } from '@api/collections/members/controllers/members.controller';
import { TeamMentionsController } from '@api/collections/members/controllers/team-mentions.controller';
import { ModelsController } from '@api/collections/models/controllers/models.controller';
import { MonitoredAccountsController } from '@api/collections/monitored-accounts/controllers/monitored-accounts.controller';
import { NewsletterSendsController } from '@api/collections/newsletter-sends/controllers/newsletter-sends.controller';
import { NewsletterSettingsController } from '@api/collections/newsletter-sends/controllers/newsletter-settings.controller';
import { BrandSubscribersController } from '@api/collections/newsletter-subscribers/controllers/brand-subscribers.controller';
import { OrganizationsController } from '@api/collections/organizations/controllers/organizations.controller';
import { OrganizationsMembersController } from '@api/collections/organizations/controllers/organizations-members.controller';
import { OutreachCampaignTargetsController } from '@api/collections/outreach-campaigns/controllers/outreach-campaign-targets.controller';
import { OutreachCampaignsController } from '@api/collections/outreach-campaigns/controllers/outreach-campaigns.controller';
import { PersonasController } from '@api/collections/personas/controllers/personas.controller';
import { PostsOperationsController } from '@api/collections/posts/controllers/operations/posts-operations.controller';
import { PostsController } from '@api/collections/posts/controllers/posts.controller';
import { PresetsController } from '@api/collections/presets/controllers/presets.controller';
import { ProjectsController } from '@api/collections/projects/controllers/projects.controller';
import { ReplyBotConfigsController } from '@api/collections/reply-bot-configs/controllers/reply-bot-configs.controller';
import { SocialInboxController } from '@api/collections/social-inbox/controllers/social-inbox.controller';
import { SocialReplyCampaignController } from '@api/collections/social-inbox/controllers/social-reply-campaign.controller';
import { TagsController } from '@api/collections/tags/controllers/tags.controller';
import { TasksController } from '@api/collections/tasks/controllers/tasks.controller';
import { WorkspaceInboxReadController } from '@api/collections/tasks/controllers/workspace-inbox-read.controller';
import { TrainingsController } from '@api/collections/trainings/controllers/trainings.controller';
import { WorkflowWebhookManagementController } from '@api/collections/workflows/controllers/workflow-webhook-management.controller';
import { createScopeBoundaryApp } from '@api/helpers/guards/api-key/api-key-http-app.testing';
import { BeehiivController } from '@api/services/integrations/beehiiv/controllers/beehiiv.controller';
import { FacebookController } from '@api/services/integrations/facebook/controllers/facebook.controller';
import { GoogleBusinessController } from '@api/services/integrations/google-business/controllers/google-business.controller';
import { GoogleSearchConsoleController } from '@api/services/integrations/google-search-console/controllers/google-search-console.controller';
import { SlackController } from '@api/services/integrations/slack/controllers/slack.controller';
import { StripeController } from '@api/services/integrations/stripe/controllers/stripe.controller';
import { UserStripeController } from '@api/services/integrations/stripe/controllers/user-stripe.controller';
import { ThreadsController } from '@api/services/integrations/threads/controllers/threads.controller';
import { YoutubeController } from '@api/services/integrations/youtube/controllers/youtube.controller';
import {
  API_KEY_SCOPE_PRESETS,
  MCP_CLAUDE_SCOPE_CEILING,
  PARTNER_API_KEY_KIND,
} from '@genfeedai/contracts/constants';

const ADMIN_ROUTES = [
  'POST /agent-campaigns',
  'DELETE /agent-campaigns/:id',
  'POST /agent-strategies',
  'DELETE /agent-strategies/:id',
  'GET /agent/memories',
  'GET /agent/memories/:id/revisions',
  'GET /agent/memories/:id/revisions/:revisionId',
  'GET /agent/memories/brands/:brandId',
  'GET /agent/memories/personal',
  'GET /agent/threads/:threadId/shares',
  'GET /agent/transfers',
  'GET /agent/transfers/:id',
  'GET /agent/transfers/conversations',
  'GET /bot-activities',
  'GET /bot-activities/:id',
  'GET /bot-activities/reply-queue/usage',
  'GET /bot-activities/stats/summary',
  'POST /bots',
  'DELETE /bots/:id',
  'PATCH /bots/:id',
  'GET /bots/:id/livestream-session',
  'GET /brands/:brandId/newsletter/sends',
  'GET /brands/:brandId/newsletter/settings',
  'GET /brands/:brandId/newsletter/subscribers',
  'GET /brands/:brandId/newsletter/subscribers/export',
  'GET /brands/:brandId/newsletter/subscribers/stats',
  'GET /brands/:brandId/newsletter/usage',
  'POST /evaluations',
  'DELETE /evaluations/:id',
  'PATCH /evaluations/:id',
  'PATCH /folders/:id',
  'PATCH /font-families/:id',
  'GET /members',
  'GET /members/:memberId',
  'POST /models',
  'DELETE /models/:id',
  'POST /monitored-accounts',
  'DELETE /monitored-accounts/:id',
  'PATCH /monitored-accounts/:id',
  'GET /newsletters/:newsletterId/email-preview',
  'DELETE /organizations/:id',
  'PATCH /organizations/:id',
  'GET /organizations/:organizationId/members',
  'GET /outreach-campaigns',
  'GET /outreach-campaigns/:id',
  'PATCH /outreach-campaigns/:id',
  'GET /outreach-campaigns/:id/analytics',
  'GET /outreach-campaigns/:id/targets',
  'POST /personas',
  'DELETE /projects/:id',
  'GET /reply-bot-configs',
  'POST /reply-bot-configs',
  'DELETE /reply-bot-configs/:id',
  'GET /reply-bot-configs/:id',
  'PATCH /reply-bot-configs/:id',
  'GET /reply-bot-configs/author-reply/inbox',
  'GET /reply-bot-configs/warmup/targets',
  'GET /services/beehiiv/publications',
  'GET /services/beehiiv/subscribers',
  'GET /services/facebook/:credentialId/pages',
  'GET /services/google-business/:credentialId/locations',
  'GET /services/google-business/connect-readiness',
  'GET /services/google-search-console/connect-readiness',
  'GET /services/google-search-console/report',
  'GET /services/google-search-console/search-analytics',
  'GET /services/google-search-console/sites',
  'GET /services/slack/channels',
  'GET /services/stripe/portal',
  'GET /services/threads/connect-readiness',
  'GET /services/youtube/playlists',
  'PATCH /tags/:id',
  'DELETE /tasks/:id',
  'GET /tasks/inbox/read-state',
  'GET /team/mentions',
  'DELETE /trainings/:id',
  'PATCH /trainings/:id',
  'GET /users/stripe/portal',
  'GET /workflows/:workflowId/webhook',
] as const;

const MESSAGE_ROUTES = [
  'GET /messages',
  'GET /messages/unread-count',
  'GET /messages/:conversationId',
  'GET /messages/:conversationId/messages',
  'GET /message-campaigns',
  'GET /message-campaigns/:campaignId',
  'GET /message-campaigns/:campaignId/recipients',
] as const;

const POST_WRITE_ROUTES = ['PATCH /posts/:id', 'DELETE /posts/:id'] as const;

/** Inherited reads any key that can read may call. */
const OPEN_READS = [
  'GET /ad-watched-advertisers',
  'GET /ad-watched-advertisers/:id',
  'GET /agent-campaigns',
  'GET /agent-campaigns/:id',
  'GET /agent-strategies/:id',
  'GET /bots',
  'GET /bots/:id',
  'GET /elements/blacklists',
  'GET /elements/camera-movements',
  'GET /elements/cameras',
  'GET /elements/lenses',
  'GET /elements/lightings',
  'GET /elements/moods',
  'GET /elements/sounds',
  'GET /elements/styles',
  'GET /evaluations',
  'GET /evaluations/:id',
  'GET /folders',
  'GET /links',
  'GET /links/:id',
  'GET /models/:id',
  'GET /monitored-accounts',
  'GET /organizations/:id',
  'GET /personas/:id',
  'GET /presets/:id',
  'GET /projects',
  'GET /projects/:id',
  'GET /tags',
  'GET /tags/:id',
  'GET /tasks',
] as const;

const SELF_SERVICE_KEYS: readonly [string, readonly string[]][] = [
  ['read preset', API_KEY_SCOPE_PRESETS.read],
  ['content preset', API_KEY_SCOPE_PRESETS.content],
  ['mcp preset', API_KEY_SCOPE_PRESETS.mcp],
  ['full preset', API_KEY_SCOPE_PRESETS.full],
  ['Claude connector', MCP_CLAUDE_SCOPE_CEILING],
];

const MEDIA_SCOPES = [
  'images:read',
  'images:create',
  'images:delete',
  'videos:create',
] as const;

const PARTNER_KEY = {
  metadata: { kind: PARTNER_API_KEY_KIND },
  scopes: ['posts:read', 'posts:draft', 'posts:schedule', 'posts:publish'],
};

describe('API key access to account data and organization setup', () => {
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
      AdWatchedAdvertisersController,
      AgentCampaignsController,
      AgentMemoriesController,
      AgentStrategiesController,
      AgentThreadSharesController,
      AgentTransfersController,
      BeehiivController,
      BotActivitiesController,
      BotsController,
      BrandSubscribersController,
      ElementsBlacklistsController,
      ElementsCameraMovementsController,
      ElementsCamerasController,
      ElementsLensesController,
      ElementsLightingsController,
      ElementsMoodsController,
      ElementsSoundsController,
      ElementsStylesController,
      EvaluationsController,
      FacebookController,
      FoldersController,
      FontFamiliesController,
      GoogleBusinessController,
      GoogleSearchConsoleController,
      LinksController,
      MembersController,
      ModelsController,
      MonitoredAccountsController,
      NewsletterSendsController,
      NewsletterSettingsController,
      OrganizationsController,
      OrganizationsMembersController,
      OutreachCampaignTargetsController,
      OutreachCampaignsController,
      PersonasController,
      PostsController,
      PostsOperationsController,
      PresetsController,
      ProjectsController,
      ReplyBotConfigsController,
      SlackController,
      SocialInboxController,
      SocialReplyCampaignController,
      StripeController,
      TagsController,
      TasksController,
      TeamMentionsController,
      ThreadsController,
      TrainingsController,
      UserStripeController,
      WorkflowWebhookManagementController,
      WorkspaceInboxReadController,
      YoutubeController,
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

  it.each(SELF_SERVICE_KEYS)(
    'closes the admin routes to a %s',
    async (_kind, scopes) => {
      expect(await exceptions(ADMIN_ROUTES, 'refused', { scopes })).toEqual([]);
    },
  );

  it('opens the admin routes to an admin key', async () => {
    expect(
      await exceptions(ADMIN_ROUTES, 'allowed', { scopes: ['admin'] }),
    ).toEqual([]);
  });

  it.each(SELF_SERVICE_KEYS)(
    'keeps messages and inherited reads open to a %s',
    async (_kind, scopes) => {
      expect(
        await exceptions([...MESSAGE_ROUTES, ...OPEN_READS], 'allowed', {
          scopes,
        }),
      ).toEqual([]);
    },
  );

  it('closes messages and post writes to a key that holds only media scopes', async () => {
    expect(
      await exceptions([...MESSAGE_ROUTES, ...POST_WRITE_ROUTES], 'refused', {
        scopes: MEDIA_SCOPES,
      }),
    ).toEqual([]);
  });

  it('opens post writes to a key that schedules posts', async () => {
    expect(
      await exceptions(POST_WRITE_ROUTES, 'allowed', {
        scopes: ['posts:schedule'],
      }),
    ).toEqual([]);
  });

  it('lets a drafting key edit a post but not delete one', async () => {
    const key = { scopes: ['posts:draft'] };

    expect(await boundary.ask('PATCH /posts/:id', key)).toBe('allowed');
    expect(await boundary.ask('DELETE /posts/:id', key)).toBe('refused');
  });

  it('stays closed to partner keys, whatever they hold', async () => {
    expect(
      await exceptions(
        [
          ...ADMIN_ROUTES,
          ...MESSAGE_ROUTES,
          ...POST_WRITE_ROUTES,
          ...OPEN_READS,
        ],
        'refused',
        PARTNER_KEY,
      ),
    ).toEqual([]);
  });
});
