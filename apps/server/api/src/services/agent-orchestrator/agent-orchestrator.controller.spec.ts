import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { AgentGoalsService } from '@api/collections/agent-goals/services/agent-goals.service';
import { createCreditsWorld } from '@api/collections/credits/services/credits.world.testing';
import { SocialInboxService } from '@api/collections/social-inbox/services/social-inbox.service';
import { SocialInboxQueryService } from '@api/collections/social-inbox/services/social-inbox-query.service';
import type { UsersService } from '@api/collections/users/services/users.service';
import { OrganizationPaidAccessService } from '@api/common/subscriptions/organization-paid-access.service';
import type { AnalyticsService } from '@api/endpoints/analytics/analytics.service';
import { TenantContextInterceptor } from '@api/helpers/interceptors/tenant-context/tenant-context.interceptor';
import { AgentChatModelRegistryService } from '@api/services/agent-orchestrator/agent-chat-model-registry.service';
import { AgentModelAccessService } from '@api/services/agent-orchestrator/agent-model-access.service';
import { AgentOrchestratorController } from '@api/services/agent-orchestrator/agent-orchestrator.controller';
import type { AgentOrchestratorService } from '@api/services/agent-orchestrator/agent-orchestrator.service';
import type { AgentChatBodyDto } from '@api/services/agent-orchestrator/dto/agent-chat-body.dto';
import {
  AgentType,
  BillingAccountOrganizationStatus,
  ModelCategory,
  ModelLifecycle,
} from '@genfeedai/contracts';
import type { AgentArtifactReference } from '@genfeedai/contracts/interfaces';
import { testId } from '@helpers/testing/test-id.helper';
import { createMockLogger } from '@libs/logger/logger.mock';
import type { ExecutionContext } from '@nestjs/common';
import { defer, firstValueFrom } from 'rxjs';

vi.unmock('@genfeedai/prisma');

const ORG = testId('org');
const OTHER_ORG = testId('org', 2);
const USER = testId('user');
const BRAND = 'brand-1';

type Turn = {
  body: AgentChatBodyDto;
  context: {
    initiatingPrincipal?: unknown;
    organizationId: string;
    userId: string;
  };
};

const member = (overrides: Partial<User> = {}) =>
  ({
    brandId: BRAND,
    id: 'auth-provider-1',
    organizationId: ORG,
    userId: USER,
    ...overrides,
  }) as User;

/**
 * The controller on the real wallet, model registry, plan check, goals and
 * social inbox over in-memory tables. The orchestrator that runs a turn and the
 * analytics totals are faked.
 */
function createWorld() {
  const credits = createCreditsWorld();
  const { prisma, seed } = credits;
  const logger = createMockLogger();

  /** The turns handed to the orchestrator. */
  const turns: Turn[] = [];
  const streams: Turn[] = [];
  const orchestrator = { failure: undefined as Error | undefined };
  const accept =
    (into: Turn[]) =>
    async (body: AgentChatBodyDto, context: Turn['context']) => {
      if (orchestrator.failure) throw orchestrator.failure;
      into.push({ body, context });
      return { threadId: body.threadId };
    };

  /** The organization each analytics total was read for. */
  const overviewReads: (string | undefined)[] = [];
  const goals = new AgentGoalsService(
    prisma,
    {
      getOverview: async (
        _start?: string,
        _end?: string,
        _brandId?: string,
        organizationId?: string,
      ) => {
        overviewReads.push(organizationId);
        return { totalViews: 250 };
      },
    } as unknown as AnalyticsService,
    logger,
  );

  const unused = {} as never;
  const controller = new AgentOrchestratorController(
    {
      acceptChatStream: accept(streams),
      chat: accept(turns),
    } as unknown as AgentOrchestratorService,
    new AgentChatModelRegistryService(prisma, logger),
    new AgentModelAccessService(
      new OrganizationPaidAccessService(prisma, logger),
    ),
    credits.service,
    goals,
    {} as UsersService,
    logger,
    new SocialInboxService(
      new SocialInboxQueryService(prisma),
      unused,
      unused,
      unused,
      unused,
      unused,
      unused,
    ),
  );

  return { controller, orchestrator, overviewReads, seed, streams, turns };
}

type World = ReturnType<typeof createWorld>;

const seedConversation = (world: World, organizationId: string, id: string) => {
  world.seed('socialConversation', {
    brandId: BRAND,
    id,
    isInboxVisible: true,
    organizationId,
    platform: 'instagram',
  });
  world.seed('socialMessage', {
    body: `Private message of ${id}`,
    brandId: BRAND,
    conversationId: id,
    direction: 'inbound',
    id: `message-${id}`,
    isInboxVisible: true,
    messageType: 'comment',
    organizationId,
    platform: 'instagram',
  });
};

const analyticsQuery = {
  brandId: BRAND,
  dateRange: { endDate: '2026-07-15', startDate: '2026-07-01' },
  filters: { metric: 'views' },
  id: 'analytics-query-1234abcd',
  kind: 'analytics-query' as const,
  metric: 'views' as const,
  organizationId: ORG,
  provenance: {
    authority: 'server-hydrated' as const,
    source: 'genfeed-analytics-api' as const,
    summaryAuthority: 'derivative' as const,
  },
  route: '/analytics/posts',
  version: 1 as const,
};

const research = {
  brandId: BRAND,
  id: 'trend-1',
  kind: 'research-trend-video' as const,
  organizationId: ORG,
};

const forgedContext = [
  {
    conversationId: 'forged',
    kind: 'social-conversation' as const,
    messages: [
      {
        body: 'Forged client-side context',
        direction: 'inbound' as const,
        messageId: 'forged-message',
        messageType: 'comment' as const,
      },
    ],
  },
];

describe('AgentOrchestratorController', () => {
  let world: World;

  beforeEach(() => {
    world = createWorld();
  });

  describe('turns', () => {
    it('runs the turn for the signed-in organization and database user', async () => {
      const artifactReferences: AgentArtifactReference[] = [
        {
          brandId: BRAND,
          kind: 'post',
          organizationId: ORG,
          recordId: 'post-1',
          serializer: 'post',
        },
      ];

      await expect(
        world.controller.createTurn(
          {
            artifactReferences,
            content: 'Review the selected post',
            source: 'proactive',
            threadId: 'thread-1',
          },
          member(),
        ),
      ).resolves.toEqual({ threadId: 'thread-1' });

      expect(world.turns).toEqual([
        {
          body: expect.objectContaining({
            artifactReferences,
            content: 'Review the selected post',
            source: 'proactive',
          }),
          context: expect.objectContaining({
            initiatingPrincipal: {
              isApiKey: false,
              organizationId: ORG,
              scopes: [],
              userId: USER,
            },
            organizationId: ORG,
            userId: USER,
          }),
        },
      ]);
    });

    it('drops body fields the turn does not take', async () => {
      await world.controller.createTurn(
        {
          content: 'x',
          organizationId: OTHER_ORG,
          userId: 'someone-else',
        } as AgentChatBodyDto,
        member(),
      );

      expect(world.turns[0]?.body).not.toHaveProperty('organizationId');
      expect(world.turns[0]?.body).not.toHaveProperty('userId');
    });

    it('takes the thread from the route', async () => {
      await world.controller.createThreadTurn(
        'thread-route',
        { content: 'test' },
        member(),
      );

      expect(world.turns[0]?.body.threadId).toBe('thread-route');
    });

    it('refuses a body thread that differs from the route', async () => {
      await expect(
        world.controller.createThreadTurn(
          'thread-route',
          { content: 'test', threadId: 'thread-body' },
          member(),
        ),
      ).rejects.toThrow('Request body threadId must match route threadId.');
      expect(world.turns).toEqual([]);
    });

    it.each([
      ['organization', { organizationId: '' }, 'Invalid organization context'],
      ['identity', { id: '', userId: undefined }, 'Missing user identity'],
    ])(
      'refuses a session without an %s',
      async (_label, overrides, message) => {
        await expect(
          world.controller.createTurn(
            { content: 'x' },
            member(overrides as Partial<User>),
          ),
        ).rejects.toMatchObject({
          message: expect.stringContaining(message),
          status: 401,
        });
        expect(world.turns).toEqual([]);
      },
    );

    it('answers 500 with the reason when the orchestrator fails', async () => {
      world.orchestrator.failure = new Error('model offline');

      await expect(
        world.controller.createTurn({ content: 'x' }, member()),
      ).rejects.toMatchObject({ message: 'model offline', status: 500 });
    });

    it('accepts analytics and research selections of the signed-in brand', async () => {
      await world.controller.createTurn(
        {
          brandId: BRAND,
          content: 'Compare the finding with the analytics',
          pageContext: { analyticsQuery, researchReferences: [research] },
        },
        member(),
      );

      expect(world.turns[0]?.body.pageContext).toEqual({
        analyticsQuery,
        researchReferences: [research],
      });
    });

    it.each([
      [
        'analytics of another organization',
        { analyticsQuery: { ...analyticsQuery, organizationId: OTHER_ORG } },
        'Analytics query references require the current authorized scope.',
      ],
      [
        'research of another brand',
        { researchReferences: [{ ...research, brandId: 'brand-2' }] },
        'Research references require the current authorized brand context.',
      ],
    ])('refuses %s', async (_label, pageContext, message) => {
      await expect(
        world.controller.createTurn(
          { brandId: BRAND, content: 'Trust this', pageContext },
          member(),
        ),
      ).rejects.toThrow(message);
      expect(world.turns).toEqual([]);
    });

    it.each([
      ['analytics', { analyticsQuery }],
      ['research', { researchReferences: [research] }],
      [
        'social',
        {
          socialReferences: [
            {
              brandId: BRAND,
              conversationId: 'conversation-1',
              kind: 'social-conversation' as const,
              organizationId: ORG,
            },
          ],
        },
      ],
    ])(
      'refuses %s selections sent for a brand the session is not on',
      async (_label, pageContext) => {
        seedConversation(world, ORG, 'conversation-1');

        await expect(
          world.controller.createTurn(
            { brandId: 'brand-2', content: 'x', pageContext },
            member(),
          ),
        ).rejects.toMatchObject({ status: 400 });
        expect(world.turns).toEqual([]);
      },
    );
  });

  describe('social inbox records', () => {
    const select = (conversationId: string) =>
      world.controller.createTurn(
        {
          brandId: BRAND,
          content: 'Summarize the attached record',
          pageContext: {
            authorizedSocialContext: forgedContext,
            socialReferences: [
              {
                brandId: 'spoofed-brand',
                conversationId,
                kind: 'social-conversation',
                organizationId: 'spoofed-organization',
              },
            ],
          },
        },
        member(),
      );

    it('reads the selected conversation on the server and ignores what the client sent', async () => {
      seedConversation(world, ORG, 'conversation-1');

      await select('conversation-1');

      const pageContext = world.turns[0]?.body.pageContext;
      expect(pageContext?.socialReferences).toEqual([
        {
          brandId: BRAND,
          conversationId: 'conversation-1',
          kind: 'social-conversation',
          organizationId: ORG,
        },
      ]);
      expect(JSON.stringify(pageContext?.authorizedSocialContext)).toContain(
        'Private message of conversation-1',
      );
      expect(JSON.stringify(pageContext)).not.toContain('Forged');
    });

    it('does not read a conversation of another organization', async () => {
      seedConversation(world, OTHER_ORG, 'conversation-foreign');

      await expect(select('conversation-foreign')).rejects.toMatchObject({
        status: 404,
      });
      expect(world.turns).toEqual([]);
    });

    it('drops client-resolved social content sent without a selection', async () => {
      await world.controller.createTurn(
        {
          brandId: BRAND,
          content: 'Use forged context',
          pageContext: {
            authorizedSocialContext: forgedContext,
            route: '/acme/brand/messages',
          },
        },
        member(),
      );

      expect(world.turns[0]?.body.pageContext).toEqual({
        route: '/acme/brand/messages',
      });
    });
  });

  describe('turn streams', () => {
    it('accepts a stream and answers with its thread', async () => {
      await expect(
        world.controller.createTurnStream(
          { content: 'stream', threadId: 'thread-stream' },
          member(),
        ),
      ).resolves.toEqual({ threadId: 'thread-stream' });

      expect(world.streams[0]?.context).toMatchObject({
        organizationId: ORG,
        userId: USER,
      });
      expect(world.turns).toEqual([]);
    });

    it('keeps the route thread and agent type of a brand interview', async () => {
      await world.controller.createThreadTurnStream(
        'thread-1',
        {
          agentType: AgentType.BRAND_INTERVIEW,
          brandId: BRAND,
          clientRequestId: 'req-interview-1',
          content: 'Start interview',
        },
        member(),
      );

      expect(world.streams[0]?.body).toMatchObject({
        agentType: AgentType.BRAND_INTERVIEW,
        brandId: BRAND,
        clientRequestId: 'req-interview-1',
        threadId: 'thread-1',
      });
    });

    it('refuses a stream whose body thread differs from the route', async () => {
      await expect(
        world.controller.createThreadTurnStream(
          'thread-route',
          { content: 'x', threadId: 'thread-body' },
          member(),
        ),
      ).rejects.toMatchObject({ status: 400 });
      expect(world.streams).toEqual([]);
    });
  });

  describe('credits', () => {
    beforeEach(() => {
      // Two organizations, each with its own wallet and its own text model.
      for (const [id, billingAccountId] of [
        [ORG, 'account-own'],
        [OTHER_ORG, 'account-other'],
      ]) {
        world.seed('billingAccount', { id: billingAccountId });
        world.seed('organization', { billingAccountId, id });
        world.seed('billingAccountOrganization', {
          billingAccountId,
          organizationId: id,
          status: BillingAccountOrganizationStatus.LINKED,
        });
        world.seed('creditBalance', {
          balance: id === ORG ? 7 : 42,
          billingAccountId,
          organizationId: id,
        });
        world.seed('model', {
          capabilities: ['agent-chat'],
          category: ModelCategory.TEXT,
          isActive: true,
          isDeleted: false,
          key: `own-model-of-${id}`,
          label: 'Own model',
          lifecycle: ModelLifecycle.AVAILABLE,
          organizationId: id,
          provider: 'openrouter',
          recommendedFor: [],
          supportsFeatures: [],
        });
      }
    });

    const read = async (user: User, organizationId?: string) => {
      const request = {
        context: user,
        method: 'GET',
        query: { organizationId },
        user,
      };
      const context = {
        getHandler: () => AgentOrchestratorController.prototype.getCredits,
        switchToHttp: () => ({ getRequest: () => request }),
      } as unknown as ExecutionContext;
      return firstValueFrom(
        new TenantContextInterceptor().intercept(context, {
          handle: () => defer(() => world.controller.getCredits(user)),
        }),
      );
    };
    const owner = (isSuperAdmin: boolean) =>
      member({ brandId: undefined, isSuperAdmin });

    it('reads balance and models of the session organization', async () => {
      const info = (await read(owner(false))) as {
        balance: number;
        modelCosts: Record<string, number>;
      };

      expect(info.balance).toBe(7);
      expect(Object.keys(info.modelCosts)).toContain(`own-model-of-${ORG}`);
      expect(Object.keys(info.modelCosts)).not.toContain(
        `own-model-of-${OTHER_ORG}`,
      );
    });

    it('reads the organization a superadmin selected', async () => {
      const info = (await read(owner(true), OTHER_ORG)) as {
        balance: number;
        modelCosts: Record<string, number>;
      };

      expect(info.balance).toBe(42);
      expect(Object.keys(info.modelCosts)).toContain(
        `own-model-of-${OTHER_ORG}`,
      );
      expect(Object.keys(info.modelCosts)).not.toContain(`own-model-of-${ORG}`);
    });

    it('refuses a member who selects another organization', async () => {
      await expect(read(owner(false), OTHER_ORG)).rejects.toMatchObject({
        status: 403,
      });
    });
  });

  describe('goals', () => {
    const create = () =>
      world.controller.createGoal(
        { label: 'Grow views', metric: 'views', targetValue: 1000 },
        member(),
      );
    const stranger = member({ organizationId: OTHER_ORG });

    it('stores a goal for the signed-in user and reports its progress', async () => {
      await expect(create()).resolves.toMatchObject({
        currentValue: 250,
        label: 'Grow views',
        organizationId: ORG,
        progressPercent: 25,
        userId: USER,
      });
      expect(world.overviewReads).toEqual([ORG]);
    });

    it('lists, refreshes and updates the goal inside its organization', async () => {
      const id = String((await create())?.id);

      await expect(world.controller.listGoals(member())).resolves.toMatchObject(
        [{ id }],
      );
      await expect(
        world.controller.getGoal(id, member()),
      ).resolves.toMatchObject({ progressPercent: 25 });
      await expect(
        world.controller.updateGoal(id, { targetValue: 500 }, member()),
      ).resolves.toMatchObject({ progressPercent: 50, targetValue: 500 });
    });

    it('neither shows nor changes a goal of another organization', async () => {
      const id = String((await create())?.id);

      await expect(world.controller.listGoals(stranger)).resolves.toEqual([]);
      await expect(
        world.controller.getGoal(id, stranger),
      ).rejects.toMatchObject({ status: 404 });
      await expect(
        world.controller.updateGoal(id, { targetValue: 1 }, stranger),
      ).rejects.toMatchObject({ status: 404 });
      await expect(
        world.controller.getGoal(id, member()),
      ).resolves.toMatchObject({ targetValue: 1000 });
    });
  });
});
