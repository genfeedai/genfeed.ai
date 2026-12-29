import { AsyncLocalStorage } from 'node:async_hooks';
import { AgentArtifactReferenceService } from '@api/agent-artifacts/agent-artifact-reference.service';
import { AgentStrategyAutopilotExecutionService } from '@api/collections/agent-strategies/services/agent-strategy-autopilot-execution.service';
import { AgentStrategyOpportunitiesService } from '@api/collections/agent-strategies/services/agent-strategy-opportunities.service';
import { CredentialsService } from '@api/collections/credentials/services/credentials.service';
import { PostAccountFanoutService } from '@api/collections/posts/services/post-account-fanout.service';
import { PostsService } from '@api/collections/posts/services/posts.service';
import { PublishApprovalsService } from '@api/publish-approvals/publish-approvals.service';
import { AutonomousPublishPolicyService } from '@api/services/autonomous-publishing/autonomous-publish-policy.service';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import {
  createInMemoryPrisma,
  createInMemoryTables,
  type Row,
} from '@api/shared/testing/in-memory-tables';
import {
  AgentAutonomyMode,
  BrandOsRevisionStatus,
  CredentialPlatform,
  MemberRole,
  TargetExecutionState,
  toPrismaCredentialPlatform,
} from '@genfeedai/contracts';
import { createDefaultBrandPublishPolicy } from '@genfeedai/contracts/api-types/contracts/brand-publish-policy.contract';
import { createMockLogger } from '@libs/logger/logger.mock';

vi.unmock('@genfeedai/prisma');

const ORG = 'org-1';
const BRAND = 'brand-1';
const USER = 'user-1';

/**
 * Autopilot execution on the real opportunity, post, account and publish-policy
 * services over in-memory tables. The models that write and score text, and the
 * review inbox, are faked.
 */
function createWorld({
  platforms = [CredentialPlatform.TWITTER],
  maxPostsPerDay = null as number | null,
  isApprovalRequired = false,
} = {}) {
  const tables = createInMemoryTables({
    defaults: {
      post: { isDeleted: false, parentId: null, status: 'DRAFT' },
    },
    relations: {
      member: {
        brands: {
          from: 'id',
          isMany: true,
          table: 'memberBrand',
          to: 'memberId',
        },
        organization: {
          from: 'organizationId',
          table: 'organization',
          to: 'id',
        },
        role: { from: 'roleId', table: 'role', to: 'id' },
      },
      post: {
        children: { from: 'id', isMany: true, table: 'post', to: 'parentId' },
        ingredientLinks: {
          from: 'id',
          isMany: true,
          table: 'postIngredient',
          to: 'postId',
        },
      },
    },
  });
  const database = {
    /** Runs while the brand's post-cap lock is being taken. */
    onLock: (): void => {},
  };
  // The real database gives a nested write its own connection; let it run.
  const insideTransaction = new AsyncLocalStorage<unknown>();
  const client = createInMemoryPrisma(tables, {
    methods: {
      $executeRaw: async () => 1,
      // A tagged template, or a prepared `Prisma.sql` statement.
      $queryRaw: async (
        statement: TemplateStringsArray | { strings: string[] },
      ) => {
        const parts =
          'strings' in statement ? statement.strings : [...statement];
        if (parts.join('').includes('pg_try_advisory_xact_lock'))
          database.onLock();
        return [{ isLocked: true }];
      },
    },
  }) as {
    $transaction: (work: (tx: unknown) => unknown) => Promise<unknown>;
  };
  const prisma = new Proxy(client as Row, {
    get: (known, name: string) =>
      name === '$transaction'
        ? async (work: (tx: unknown) => unknown) => {
            const open = insideTransaction.getStore();
            if (open) return work(open);
            return client.$transaction((tx) =>
              insideTransaction.run(tx, () => work(tx)),
            );
          }
        : known[name],
  }) as unknown as PrismaService;
  const logger = createMockLogger();
  const unused = {} as never;

  /** What was handed to people to review. */
  const reviews: { items: Row[] }[] = [];
  const model = { isDown: false };
  const service = new AgentStrategyAutopilotExecutionService(
    new AgentStrategyOpportunitiesService(prisma, logger),
    { record: async () => undefined } as never,
    unused,
    {
      analyzeContent: async () => {
        if (model.isDown) throw new Error('scoring model offline');
        return { overallScore: 95, scoreBreakdown: {} };
      },
    } as never,
    unused,
    new PostsService(
      prisma,
      logger,
      unused,
      undefined,
      undefined,
      new PublishApprovalsService(
        prisma as never,
        new AgentArtifactReferenceService(prisma as never, logger),
        logger,
      ),
    ),
    new PostAccountFanoutService(
      new CredentialsService(
        prisma,
        logger,
        unused,
        unused,
        unused,
        unused,
        unused,
      ),
      {
        generateContent: async (
          _organizationId: string,
          request: { platform: string },
        ) => [{ content: `Adapted for ${request.platform}` }],
      } as never,
      logger,
    ),
    {
      createManualReviewTurboRun: async (run: { items: Row[] }) => {
        reviews.push(run);
        return { id: 'run-1', items: [{}] };
      },
    } as never,
    new AutonomousPublishPolicyService(prisma, unused),
    logger,
  );

  // Cloud only publishes for an organization that is past its paid start.
  tables.insert('organization', {
    id: ORG,
    isDeleted: false,
    isProactiveOnboarding: true,
  });
  tables.insert('role', {
    id: 'role-owner',
    isDeleted: false,
    key: MemberRole.OWNER,
  });
  tables.insert('member', {
    roleId: 'role-owner',
    id: 'member-1',
    isActive: true,
    isDeleted: false,
    organizationId: ORG,
    userId: USER,
  });
  tables.insert('brand', {
    agentConfig: { autoPublish: { enabled: true, isApprovalRequired } },
    id: BRAND,
    isDeleted: false,
    organizationId: ORG,
  });
  if (maxPostsPerDay !== null)
    tables.insert('brandOsRevision', {
      brandId: BRAND,
      content: {
        policy: { ...createDefaultBrandPublishPolicy(), maxPostsPerDay },
      },
      isDeleted: false,
      organizationId: ORG,
      status: BrandOsRevisionStatus.APPROVED,
    });
  tables.insert('agentStrategy', {
    brandId: BRAND,
    config: {
      autonomyMode: AgentAutonomyMode.AUTO_PUBLISH,
      isEnabled: true,
    },
    id: 'strategy-1',
    isActive: true,
    isDeleted: false,
    organizationId: ORG,
    policies: { publishPolicy: { autoPublishEnabled: true } },
  });
  for (const platform of platforms)
    tables.insert('credential', {
      brandId: BRAND,
      id: `credential-${platform.toLowerCase()}`,
      isConnected: true,
      isDeleted: false,
      organizationId: ORG,
      platform: toPrismaCredentialPlatform(platform),
    });
  const opportunityRow = tables.insert('agentStrategyOpportunity', {
    data: { status: 'queued' },
    id: 'opportunity-1',
    isDeleted: false,
    organizationId: ORG,
    status: 'queued',
  });

  const strategy = {
    brandId: BRAND,
    // Single posts only; threads have their own spec.
    contentMix: { threadPercent: 0 },
    id: 'strategy-1',
    organizationId: ORG,
    publishPolicy: { autoPublishEnabled: true },
  } as never;
  const opportunity = {
    estimatedCreditCost: 3,
    formatCandidates: ['text'],
    id: 'opportunity-1',
    organizationId: ORG,
    platformCandidates: platforms,
    sourceType: 'evergreen',
    topic: 'Launch',
  } as never;

  return {
    database,
    model,
    reviews,
    insertPost: (columns: Row) =>
      tables.insert('post', {
        brandId: BRAND,
        isDeleted: false,
        organizationId: ORG,
        parentId: null,
        ...columns,
      }),
    opportunity: () => opportunityRow.data as Row,
    /** The posts that are due to go out. */
    scheduled: () =>
      tables
        .table('post')
        .filter(
          (post) =>
            post.targetExecutionState === TargetExecutionState.SCHEDULED,
        ),
    execute: () =>
      service.executeOpportunity(
        strategy,
        opportunity,
        USER,
        undefined,
        async () => ({
          creditsUsed: 5,
          draft: tables.insert('post', {
            brandId: BRAND,
            category: 'TEXT',
            description: 'Hello world',
            id: 'draft-1',
            isDeleted: false,
            organizationId: ORG,
            parentId: null,
            targetAttachments: [],
            targetSettings: {},
          }) as never,
        }),
      ),
  };
}

describe('AgentStrategyAutopilotExecutionService', () => {
  it('turns the draft into one scheduled post per connected account', async () => {
    const world = createWorld({
      platforms: [CredentialPlatform.TWITTER, CredentialPlatform.LINKEDIN],
    });

    await expect(world.execute()).resolves.toEqual({
      contentGenerated: 1,
      creditsUsed: 5,
    });

    const posts = world.scheduled();
    expect(posts.map((post) => post.credentialId).sort()).toEqual([
      'credential-linkedin',
      'credential-twitter',
    ]);
    expect(new Set(posts.map((post) => post.groupId)).size).toBe(1);
    expect(posts.map((post) => post.id)).toContain('draft-1');
    expect(world.opportunity()).toMatchObject({
      status: 'approved',
      metadata: { postIds: expect.arrayContaining(['draft-1']) },
    });
    expect(world.reviews).toEqual([]);
  });

  // A video channel would otherwise get a caption-only post it must reject.
  it('schedules nothing for an account whose platform needs media', async () => {
    const world = createWorld({ platforms: [CredentialPlatform.YOUTUBE] });

    await world.execute();

    expect(world.scheduled()).toEqual([]);
    expect(world.opportunity().decisionReason).toContain(
      'no connected credential was available',
    );
  });

  it('does nothing when the opportunity was already claimed', async () => {
    const world = createWorld();
    await world.execute();

    await expect(world.execute()).resolves.toEqual({
      contentGenerated: 0,
      creditsUsed: 0,
    });
    expect(world.scheduled()).toHaveLength(1);
  });

  it('holds the opportunity and passes the error on when scoring fails', async () => {
    const world = createWorld();
    world.model.isDown = true;

    await expect(world.execute()).rejects.toThrow('scoring model offline');

    expect(world.opportunity()).toMatchObject({
      status: 'held',
      decisionReason: expect.stringContaining('before retrying'),
    });
    expect(world.scheduled()).toEqual([]);
  });

  it('sends the draft to review when the brand requires approval', async () => {
    const world = createWorld({ isApprovalRequired: true });

    await world.execute();

    expect(world.scheduled()).toEqual([]);
    expect(world.reviews).toMatchObject([
      { items: [{ caption: 'Hello world', postId: 'draft-1' }] },
    ]);
    expect(world.opportunity().decisionReason).toContain(
      'publish policy requires review',
    );
  });

  describe('the daily post cap', () => {
    const today = () => ({
      scheduledDate: new Date(),
      targetExecutionState: TargetExecutionState.SCHEDULED,
    });

    it('schedules under the cap', async () => {
      const world = createWorld({ maxPostsPerDay: 1 });

      await world.execute();

      expect(world.scheduled()).toHaveLength(1);
    });

    it('sends the draft to review once the day is full', async () => {
      const world = createWorld({ maxPostsPerDay: 1 });
      world.insertPost({ id: 'earlier', ...today() });

      await world.execute();

      expect(world.scheduled().map((post) => post.id)).toEqual(['earlier']);
      expect(world.reviews).toHaveLength(1);
    });

    it('counts again under the brand lock, so a post that took the last slot wins', async () => {
      const world = createWorld({ maxPostsPerDay: 1 });
      world.database.onLock = () => {
        world.database.onLock = () => {};
        world.insertPost({ id: 'rival', ...today() });
      };

      await world.execute();

      expect(world.scheduled().map((post) => post.id)).toEqual(['rival']);
      expect(world.reviews).toHaveLength(1);
      expect(world.opportunity().decisionReason).toContain(
        'publish policy requires review',
      );
    });
  });
});
