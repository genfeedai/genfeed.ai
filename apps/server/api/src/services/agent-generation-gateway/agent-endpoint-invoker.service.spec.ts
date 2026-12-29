import {
  ACCOUNT,
  createCreditsWorld,
  NOW,
} from '@api/collections/credits/services/credits.world.testing';
import { testMcpApprovalPricing } from '@api/collections/mcp-approvals/schemas/mcp-approval-pricing.fixture';
import { approvalGenerationConstraint } from '@api/collections/mcp-approvals/schemas/mcp-approval-pricing.schema';
import { MembersService } from '@api/collections/members/services/members.service';
import { OrganizationSettingsService } from '@api/collections/organization-settings/services/organization-settings.service';
import { RequestContextMiddleware } from '@api/common/middleware/request-context.middleware';
import { OrganizationModuleAccessService } from '@api/common/organization-modules/organization-module-access.service';
import { getOrganizationModuleExecutionContext } from '@api/common/organization-modules/organization-module-execution.context';
import { CreditsGuard } from '@api/helpers/guards/credits/credits.guard';
import { ModelsGuard } from '@api/helpers/guards/models/models.guard';
import { RolesGuard } from '@api/helpers/guards/roles/roles.guard';
import { SubscriptionGuard } from '@api/helpers/guards/subscription/subscription.guard';
import { CreditsInterceptor } from '@api/helpers/interceptors/credits/credits.interceptor';
import { CreditDeductionQueueService } from '@api/queues/credit-deduction/credit-deduction-queue.service';
import type {
  AgentEndpoint,
  AgentEndpointInvocation,
} from '@api/services/agent-generation-gateway/agent-endpoint.interface';
import { AgentEndpointInvoker } from '@api/services/agent-generation-gateway/agent-endpoint-invoker.service';
import {
  ActivitySource,
  BillingAccountOrganizationStatus,
  MemberRole,
  ModelCategory,
  PlatformRole,
} from '@genfeedai/contracts';
import type { QueuedCreditChargeData } from '@genfeedai/contracts/queue';
import { testId } from '@helpers/testing/test-id.helper';
import {
  getFullBrandLimit,
  runWithBrandLimit,
} from '@libs/prisma/brand-limit.context';
import { ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Queue } from 'bullmq';
import { IsString } from 'class-validator';

vi.unmock('@genfeedai/prisma');

class TestGenerationDto {
  @IsString()
  text!: string;
}

// Role checks read only real entity ids.
const ORG = testId('org');
const MEMBER = testId('user');

/** The words a refusal carries, in its message or its HTTP body. */
const reasonOf = (work: Promise<unknown>) =>
  work.then(
    () => 'not refused',
    (error: Error & { response?: unknown }) =>
      `${error.message} ${JSON.stringify(error.response)}`,
  );

type Endpoint = AgentEndpoint<TestGenerationDto, string>;
type Call = Parameters<Endpoint['handle']>[0];

const invocation: AgentEndpointInvocation = {
  body: { text: 'a product launch' },
  principal: { organizationId: ORG, userId: MEMBER },
};

function createWorld() {
  const credits = createCreditsWorld({
    defaults: {
      member: { isActive: true, isDeleted: false },
      organization: { isDeleted: false },
      user: { isDeleted: false },
    },
    relations: {
      member: { role: { from: 'roleId', table: 'role', to: 'id' } },
      organization: {
        billingAccount: {
          from: 'billingAccountId',
          table: 'billingAccount',
          to: 'id',
        },
        billingAccountLinks: {
          from: 'id',
          isMany: true,
          table: 'billingAccountOrganization',
          to: 'organizationId',
        },
        creditReservations: {
          from: 'id',
          isMany: true,
          table: 'creditReservation',
          to: 'organizationId',
        },
        settings: {
          from: 'id',
          table: 'organizationSetting',
          to: 'organizationId',
        },
      },
    },
  });
  const { logger, prisma, seed } = credits;
  /** Platform kill switches, as Admin → Flags holds them. */
  const flags: Record<string, boolean> = {};
  /** Charges waiting for the worker. */
  const charges: QueuedCreditChargeData[] = [];
  /** The requests the handler ran for. */
  const handled: Call[] = [];
  const models = { retired: '' };

  const queue = {
    add: async (_name: string, data: QueuedCreditChargeData) => {
      charges.push(data);
    },
    getJob: async () => undefined,
  } as unknown as Queue;
  const unused = {} as never;
  const reflector = new Reflector();
  const members = new MembersService(prisma, logger, unused);
  const invoker = new AgentEndpointInvoker(
    new CreditsGuard(
      unused,
      reflector,
      credits.service,
      unused,
      unused,
      logger,
      unused,
    ),
    new CreditsInterceptor(
      new CreditDeductionQueueService(queue, logger),
      credits.service,
      logger,
      unused,
    ),
    members,
    new ModelsGuard(
      {
        assertNotRetired: async (key: string) => {
          if (key === models.retired)
            throw new ForbiddenException(`${key} is retired`);
          return null;
        },
      } as never,
      reflector,
    ),
    prisma,
    new RequestContextMiddleware(
      { getPublisher: () => null } as never,
      logger,
      new OrganizationSettingsService(prisma, logger, unused, unused),
      { findOne: async () => null } as never,
      prisma,
    ),
    new RolesGuard(reflector, members),
    new SubscriptionGuard(logger, reflector, credits.service),
    new OrganizationModuleAccessService(prisma, unused, {
      getFeatureSettingsState: async () => ({
        isResolved: true,
        settings: { flags },
      }),
    } as never),
  );

  seed('organization', { billingAccountId: ACCOUNT, id: ORG });
  seed('billingAccountOrganization', {
    billingAccountId: ACCOUNT,
    organizationId: ORG,
    status: BillingAccountOrganizationStatus.LINKED,
  });
  seed('organizationSetting', { id: 'settings-own', organizationId: ORG });
  seed('user', { id: MEMBER });
  seed('role', { id: 'role-owner', key: MemberRole.OWNER });
  const membership = seed('member', {
    organizationId: ORG,
    roleId: 'role-owner',
    userId: MEMBER,
  });

  const endpoint = (overrides: Partial<Endpoint> = {}): Endpoint => ({
    creditsConfig: {
      amount: 10,
      description: 'Image generation',
      source: ActivitySource.IMAGE_GENERATION,
    },
    dto: TestGenerationDto,
    handle: async (call) => {
      handled.push(call);
      return 'generated';
    },
    hasCreditsInterceptor: true,
    hasRolesGuard: true,
    organizationModule: { moduleId: 'playground' },
    originalUrl: '/v1/images',
    requiredRoles: [MemberRole.OWNER],
    ...overrides,
  });
  const free = (overrides: Partial<Endpoint> = {}) =>
    endpoint({
      creditsConfig: undefined,
      hasCreditsInterceptor: false,
      ...overrides,
    });

  return {
    ...credits,
    charges,
    endpoint,
    flags,
    free,
    handled,
    invoker,
    membership,
    models,
    /** Credits still held for work that has not been settled. */
    held: () => credits.wallet.heldAmount,
  };
}

type World = ReturnType<typeof createWorld>;

/** Refused before the handler, with nothing held or charged. */
async function expectRefused(
  world: World,
  endpoint: Endpoint,
  reason: string | RegExp,
  call: AgentEndpointInvocation = invocation,
) {
  await expect(reasonOf(world.invoker.invoke(endpoint, call))).resolves.toMatch(
    reason,
  );
  expect(world.handled).toEqual([]);
  expect(world.rows('creditReservation')).toEqual([]);
  expect(world.charges).toEqual([]);
}

describe('AgentEndpointInvoker', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  describe('a billable call', () => {
    it('holds the price before the handler runs and queues its charge after', async () => {
      const world = createWorld();
      let heldDuringHandler: unknown;

      await expect(
        world.invoker.invoke(
          world.endpoint({
            handle: async () => {
              heldDuringHandler = world.held();
              return 'generated';
            },
          }),
          invocation,
        ),
      ).resolves.toBe('generated');

      expect(heldDuringHandler).toBe(10);
      const [hold] = world.rows('creditReservation');
      expect(world.charges).toMatchObject([
        {
          amount: 10,
          description: 'Image generation',
          organizationId: ORG,
          reservationId: hold?.id,
          source: ActivitySource.IMAGE_GENERATION,
          userId: MEMBER,
        },
      ]);
    });

    it('gives the hold back and charges nothing when the handler fails', async () => {
      const world = createWorld();

      await expect(
        reasonOf(
          world.invoker.invoke(
            world.endpoint({
              handle: async () => {
                throw new Error('provider timeout');
              },
            }),
            invocation,
          ),
        ),
      ).resolves.toMatch('provider timeout');

      expect(world.held()).toBe(0);
      expect(world.wallet.balance).toBe(100);
      expect(world.charges).toEqual([]);
    });

    it.each([
      ['a body the endpoint refuses', { text: 42 }],
      ['a retired model', { model: 'vendor/retired', text: 'A cat' }],
    ])('gives the hold back for %s', async (_name, body) => {
      const world = createWorld();
      world.models.retired = 'vendor/retired';

      await reasonOf(
        world.invoker.invoke(
          world.endpoint({
            modelValidation: { category: ModelCategory.IMAGE },
          }),
          {
            ...invocation,
            body,
          },
        ),
      );

      expect(world.handled).toEqual([]);
      expect(world.held()).toBe(0);
      expect(world.charges).toEqual([]);
    });

    it('labels the charge for the calling surface without changing the price', async () => {
      const world = createWorld();

      await world.invoker.invoke(world.endpoint(), {
        ...invocation,
        creditsAttribution: {
          description: 'Bot media generation',
          source: ActivitySource.BOT_GENERATION,
        },
      });

      expect(world.charges).toMatchObject([
        {
          amount: 10,
          description: 'Bot media generation',
          source: ActivitySource.BOT_GENERATION,
        },
      ]);
    });

    it('refuses a wallet that cannot pay', async () => {
      const world = createWorld();
      world.wallet.balance = 5;

      await expectRefused(world, world.endpoint(), /credits/i);
    });

    it('refuses to run when nothing would ever settle the hold', async () => {
      const world = createWorld();

      await expectRefused(
        world,
        world.endpoint({
          hasCreditsInterceptor: false,
          originalUrl: '/v1/images/upscale',
        }),
        '/v1/images/upscale',
      );
    });
  });

  describe('a server-approved price', () => {
    const quote = () => {
      const constraint = approvalGenerationConstraint(testMcpApprovalPricing());
      if (!constraint) throw new Error('test quote unavailable');
      return constraint;
    };

    it('reaches the handler on the deferred credit config', async () => {
      const world = createWorld();
      const constraint = quote();

      await world.invoker.invoke(
        world.endpoint({ shouldDeferCreditsUntilModelResolution: true }),
        { ...invocation, approvedGenerationQuote: constraint },
      );

      expect(world.handled[0]?.request.creditsConfig).toMatchObject({
        approvedGenerationQuote: constraint,
        deferred: true,
      });
      expect(world.rows('creditReservation')).toEqual([]);
    });

    it.each([
      ['/v1/images', false],
      ['/v1/music', true],
      ['/v1/alternate', true],
    ])(
      'is refused by an endpoint that cannot apply it: %s, deferred %s',
      async (originalUrl, shouldDeferCreditsUntilModelResolution) => {
        const world = createWorld();

        await expectRefused(
          world,
          world.endpoint({
            originalUrl,
            shouldDeferCreditsUntilModelResolution,
          }),
          'supported deferred',
          { ...invocation, approvedGenerationQuote: quote() },
        );
      },
    );
  });

  describe('who may call', () => {
    it('refuses a user who is not a member of the organization', async () => {
      const world = createWorld();
      world.membership.organizationId = 'org-other';

      await expectRefused(
        world,
        world.endpoint({ hasRolesGuard: false }),
        'not a member',
      );
    });

    it('asks a platform superadmin for membership, since no client address is known here', async () => {
      const world = createWorld();
      const [user] = world.rows('user');
      if (user) Object.assign(user, { platformRole: PlatformRole.SUPERADMIN });
      world.membership.isActive = false;

      await expectRefused(
        world,
        world.endpoint({ hasRolesGuard: false }),
        'not a member',
      );
    });

    it('refuses a deleted user', async () => {
      const world = createWorld();
      const [user] = world.rows('user');
      if (user) Object.assign(user, { isDeleted: true });

      await expectRefused(world, world.endpoint(), 'not a known user');
    });

    it('refuses a call that names no organization', async () => {
      const world = createWorld();

      await expectRefused(
        world,
        world.endpoint(),
        'A user and an organization are required',
        { ...invocation, principal: { organizationId: ' ', userId: MEMBER } },
      );
    });

    it('applies the role requirement of the controller', async () => {
      const world = createWorld();

      await expectRefused(
        world,
        world.endpoint({ requiredRoles: [MemberRole.ADMIN] }),
        'Required roles',
      );
    });

    it('asks for no role where the controller has no roles guard', async () => {
      const world = createWorld();

      await expect(
        world.invoker.invoke(
          world.free({
            hasRolesGuard: false,
            isSubscriptionCheckSkipped: true,
            requiredRoles: [MemberRole.ADMIN],
          }),
          invocation,
        ),
      ).resolves.toBe('generated');
    });
  });

  it('refuses a body that names another organization', async () => {
    const world = createWorld();

    await expectRefused(world, world.endpoint(), 'Roles - Forbidden', {
      ...invocation,
      body: { ...invocation.body, organizationId: testId('org', 2) },
    });
  });

  describe('module and subscription gates', () => {
    const forged: AgentEndpointInvocation = {
      ...invocation,
      body: {
        ...invocation.body,
        moduleId: 'playground',
      },
    };

    it('blocks a switched-off module, whatever the body claims', async () => {
      const world = createWorld();
      world.flags.automation = false;

      await expectRefused(
        world,
        world.endpoint({
          isSubscriptionCheckSkipped: true,
          organizationModule: { moduleId: 'automation' },
        }),
        'Route not found',
        forged,
      );
    });

    it('requires the endpoint to name the module that owns it', async () => {
      const world = createWorld();
      const endpoint = world.endpoint();
      Reflect.deleteProperty(endpoint, 'organizationModule');

      await expectRefused(
        world,
        endpoint,
        'Endpoint module ownership is required',
      );
    });

    it('asks for write access unless the endpoint declares an export', async () => {
      const world = createWorld();
      const organization = world
        .rows('organization')
        .find((row) => row.id === ORG);
      if (organization) Object.assign(organization, { isDeleted: true });
      const messages = (operation?: 'export') =>
        world.free({
          isSubscriptionCheckSkipped: true,
          organizationModule: { moduleId: 'messages', operation },
        });

      await expectRefused(world, messages(), /module access/i);
      await expect(
        world.invoker.invoke(messages('export'), invocation),
      ).resolves.toBe('generated');
    });

    it('runs the handler inside the endpoint module of the authenticated organization', async () => {
      const world = createWorld();
      let inside: unknown;

      await world.invoker.invoke(
        world.endpoint({
          handle: async () => {
            await Promise.resolve();
            inside = getOrganizationModuleExecutionContext();
            return 'generated';
          },
          hasRolesGuard: false,
          organizationModule: { moduleId: 'storyboard' },
        }),
        { ...forged, body: { ...forged.body, organizationId: 'forged' } },
      );

      expect(inside).toEqual({ moduleId: 'storyboard', organizationId: ORG });
      expect(getOrganizationModuleExecutionContext()).toBeUndefined();
    });

    it('requires a plan or credits for an unmetered endpoint', async () => {
      const world = createWorld();
      world.wallet.balance = 0;

      await expectRefused(world, world.free(), 'subscription is required');
    });

    it('leaves an endpoint without a subscription guard open', async () => {
      const world = createWorld();
      world.wallet.balance = 0;

      await expect(
        world.invoker.invoke(
          world.free({ isSubscriptionCheckSkipped: true }),
          invocation,
        ),
      ).resolves.toBe('generated');
    });
  });

  describe('the request the handler sees', () => {
    it('gets a validated body and the resolved identity', async () => {
      const world = createWorld();

      await world.invoker.invoke(world.endpoint(), invocation);

      const [call] = world.handled;
      expect(call?.dto).toBeInstanceOf(TestGenerationDto);
      expect(call?.dto.text).toBe('a product launch');
      expect(call?.user).toMatchObject({
        isSuperAdmin: false,
        organizationId: ORG,
        userId: MEMBER,
      });
      expect(call?.request.context).toMatchObject({ organizationId: ORG });
    });

    it('never runs on a body the endpoint does not accept', async () => {
      const world = createWorld();

      await expect(
        reasonOf(
          world.invoker.invoke(world.endpoint(), {
            ...invocation,
            body: { text: 42 },
          }),
        ),
      ).resolves.toMatch('Validation failed');

      expect(world.handled).toEqual([]);
      expect(world.charges).toEqual([]);
    });

    it('never runs with a model the organization may not use', async () => {
      const world = createWorld();
      world.models.retired = 'old/model';

      await expect(
        reasonOf(
          world.invoker.invoke(
            world.endpoint({
              modelValidation: { category: ModelCategory.IMAGE },
            }),
            {
              ...invocation,
              body: { ...invocation.body, model: 'old/model' },
            },
          ),
        ),
      ).resolves.toMatch('old/model is retired');

      expect(world.handled).toEqual([]);
      expect(world.charges).toEqual([]);
    });

    it("carries the calling key's brand limit", async () => {
      const world = createWorld();

      await world.invoker.invoke(world.endpoint(), {
        ...invocation,
        principal: { ...invocation.principal, allowedBrandIds: ['brand-2'] },
      });

      expect(world.handled[0]?.user).toMatchObject({
        allowedBrandIds: ['brand-2'],
      });
    });

    it('generates with what is shared with a limited key, not known as a key here', async () => {
      const world = createWorld();
      let seen: unknown;

      await runWithBrandLimit(
        ['brand-2'],
        () =>
          world.invoker.invoke(
            world.endpoint({
              handle: async ({ user }) => {
                seen = {
                  isApiKey: user.isApiKey ?? null,
                  limit: getFullBrandLimit()?.brandIds,
                  sharedCharactersIn: getFullBrandLimit()?.sharedCharactersIn,
                };
                return 'generated';
              },
            }),
            {
              ...invocation,
              principal: {
                ...invocation.principal,
                allowedBrandIds: ['brand-2'],
              },
            },
          ),
        ORG,
      );

      expect(seen).toEqual({
        isApiKey: null,
        limit: ['brand-2'],
        sharedCharactersIn: ORG,
      });
    });
  });
});
