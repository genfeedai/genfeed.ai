import { AgentArtifactReferenceService } from '@api/agent-artifacts/agent-artifact-reference.service';
import { CredentialPublishingReadinessService } from '@api/collections/credentials/services/credential-publishing-readiness.service';
import { TikTokBookingAudienceService } from '@api/collections/credentials/services/tiktok-booking-audience.service';
import { createFakeTikTok } from '@api/collections/credentials/services/tiktok-booking-audience.testing';
import type { CreditsUtilsService } from '@api/collections/credits/services/credits.utils.service';
import { PostGroupBatchService } from '@api/collections/post-groups/services/post-group-batch.service';
import { PostGroupContractService } from '@api/collections/post-groups/services/post-group-contract.service';
import { PostGroupIdempotencyService } from '@api/collections/post-groups/services/post-group-idempotency.service';
import { PostGroupPersistenceService } from '@api/collections/post-groups/services/post-group-persistence.service';
import { PostGroupReadinessService } from '@api/collections/post-groups/services/post-group-readiness.service';
import { PostGroupsService } from '@api/collections/post-groups/services/post-groups.service';
import type { ScheduledPostWorkflowQueueService } from '@api/collections/posts/services/scheduled-post-workflow-queue.service';
import { PublishApprovalsService } from '@api/collections/publish-approvals/services/publish-approvals.service';
import { PublishingProviderSetupService } from '@api/collections/publishing-setup/services/publishing-provider-setup.service';
import { XPostingBillingGate } from '@api/common/subscriptions/x-posting-billing-gate.service';
import { PostLifecycleService } from '@api/post-lifecycle/post-lifecycle.service';
import type { IPublishApprovalHold } from '@api/publish-approvals/publish-approval-hold';
import type { ActivityRecorderService } from '@api/services/activity-recording/activity-recorder.service';
import type { RecordActivityInput } from '@api/services/activity-recording/activity-recording.types';
import type { AuthorizedMediaUrlService } from '@api/services/media-urls/authorized-media-url.service';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import {
  createInMemoryPrisma,
  createInMemoryTables,
  type InMemoryTablesOptions,
  type Row,
} from '@api/shared/testing/in-memory-tables';
import {
  CredentialPlatform,
  MemberRole,
  PostCategory,
  PublishApprovalStatus,
  ReleaseStatus,
} from '@genfeedai/contracts';
import { SubscriptionStatus } from '@genfeedai/prisma';
import type { ConfigService } from '@libs/config/config.service';
import { createMockLogger } from '@libs/logger/logger.mock';
import type { ModuleRef } from '@nestjs/core';

export const ORG = 'org-1';
export const MEMBER = 'user-1';
/** What the clock reads in these specs. */
export const NOW = new Date('2026-07-08T22:25:13.000Z');

/** When the releases of these specs go out. */
export const DUE = '2026-07-09T12:00:00.000Z';

/** One X target of a release request. */
export const target = (columns: Row = {}): Row => ({
  credentialId: 'cred-x',
  platform: CredentialPlatform.TWITTER,
  ...columns,
});
export const dueTarget = (columns: Row = {}): Row =>
  target({ scheduledDate: DUE, ...columns });
/** The body of a request for a draft release. */
export const draft = (columns: Row = {}): Row => ({
  baseContent: 'Launch note for X',
  brandId: 'brand-1',
  status: ReleaseStatus.DRAFT,
  targets: [target()],
  timezone: 'UTC',
  title: 'Launch note',
  ...columns,
});
export const scheduled = (columns: Row = {}): Row =>
  draft({
    status: ReleaseStatus.SCHEDULED,
    targets: [dueTarget()],
    ...columns,
  });

const ADDRESS_KEY = /UR[IL]$/;

const RELATIONS = {
  member: {
    brands: { from: 'id', isMany: true, table: 'memberBrand', to: 'memberId' },
    organization: { from: 'organizationId', table: 'organization', to: 'id' },
    role: { from: 'roleId', table: 'role', to: 'id' },
  },
  organization: {
    apiKeys: {
      from: 'id',
      isMany: true,
      table: 'apiKey',
      to: 'organizationId',
    },
    creditTransactions: {
      from: 'id',
      isMany: true,
      table: 'creditTransaction',
      to: 'organizationId',
    },
    subscriptions: {
      from: 'id',
      isMany: true,
      table: 'subscription',
      to: 'organizationId',
    },
    user: { from: 'userId', table: 'user', to: 'id' },
    warmupAccounts: {
      from: 'id',
      isMany: true,
      table: 'warmupAccount',
      to: 'organizationId',
    },
  },
  post: {
    children: { from: 'id', isMany: true, table: 'post', to: 'parentId' },
    ingredientLinks: {
      from: 'id',
      isMany: true,
      shared: ['organizationId'],
      table: 'postIngredient',
      to: 'postId',
    },
    publishApproval: {
      from: 'publishApprovalId',
      table: 'publishApproval',
      to: 'id',
    },
    publishApprovals: {
      from: 'id',
      isMany: true,
      table: 'publishApproval',
      to: 'postId',
    },
    tags: { from: 'id', isMany: true, table: 'tag', to: 'postId' },
  },
  ingredient: {
    postLinks: {
      from: 'id',
      isMany: true,
      table: 'postIngredient',
      to: 'ingredientId',
    },
  },
  postIngredient: {
    ingredient: { from: 'ingredientId', table: 'ingredient', to: 'id' },
    post: { from: 'postId', table: 'post', to: 'id' },
  },
} as const;

/** What the database fills in for the post columns these services read. */
const POST_DEFAULTS = {
  analyticsCollectionState: 'unavailable',
  analyticsFailureCount: 0,
  category: PostCategory.TEXT,
  order: 0,
  retryCount: 0,
  status: 'draft',
};

/**
 * One organization with one brand and one connected X channel, `cred-x`. The
 * release service, its contract, readiness, idempotency and storage, the post
 * lifecycle, the version pins and the approvals are the real services on
 * in-memory tables. The brand policy check, the wallet, the channel setup, the
 * alerts and the publish queue are fakes; the last two keep what they receive.
 * A spec whose services use more tables says what the
 * database knows about them.
 */
export function createPostGroupsWorld({
  computed,
  defaults,
  relations = {},
  unique,
}: InMemoryTablesOptions = {}) {
  const tables = createInMemoryTables({
    computed,
    defaults: { post: POST_DEFAULTS, ...defaults },
    relations: {
      ...RELATIONS,
      ...relations,
      member: { ...RELATIONS.member, ...relations.member },
      organization: { ...RELATIONS.organization, ...relations.organization },
    },
    unique: {
      contentVersionPin: ['organizationId', 'idempotencyKey'],
      postGroup: ['organizationId', 'idempotencyKey'],
      postIngredient: ['postId', 'ingredientId'],
      publishApproval: ['organizationId', 'postId', 'scopeDigest'],
      ...unique,
    },
  });
  const jobs: Row[] = [];
  const alerts: RecordActivityInput[] = [];
  let openTransactions = 0;
  const world = {
    balance: 1000,
    /** Whether a query outside the open transaction waits forever. */
    isPoolFull: false,
    /** Runs before a post is put in the publish queue. */
    onEnqueue: (_job: Row): void => {},
    /** The brand policy check of a post; throw to refuse the post. */
    onPolicyCheck: async (_post: Row): Promise<void> => {},
    /** Answers the SQL of the release list and of the post numbers. */
    onRawQuery: (_statement: { sql: string; values: unknown[] }): Row[] => [],
  };

  const client = createInMemoryPrisma(tables, {
    methods: {
      $executeRaw: async () => 0,
      $queryRaw: async (statement: { sql: string; values: unknown[] }) =>
        world.onRawQuery(statement),
    },
  }) as { $transaction: (work: unknown) => Promise<unknown> } & Row;
  const prisma = new Proxy(client, {
    get: (known, name: string) =>
      name === '$transaction'
        ? async (work: unknown) => {
            openTransactions += 1;
            try {
              // A list of writes is already running: each is a query.
              return Array.isArray(work)
                ? await Promise.all(work)
                : await known.$transaction(work);
            } finally {
              openTransactions -= 1;
            }
          }
        : known[name],
  }) as unknown as PrismaService;
  const logger = createMockLogger();
  const config = {
    get: (key: string) =>
      ADDRESS_KEY.test(key) ? 'https://app.genfeed.ai/callback' : 'configured',
  } as unknown as ConfigService;
  const row = (table: string, id: string): Row => {
    const found = tables.table(table).find((candidate) => candidate.id === id);
    if (!found) throw new Error(`No ${table} ${id}`);
    return found;
  };

  const contract = new PostGroupContractService();
  const tiktok = createFakeTikTok(tables);
  const readiness = new PostGroupReadinessService(
    new CredentialPublishingReadinessService(
      new PublishingProviderSetupService(config),
      { get: () => undefined } as unknown as ModuleRef,
      prisma,
    ),
    new XPostingBillingGate({
      getOrganizationCreditsBalance: async (
        _organizationId: string,
        tx?: { post?: unknown },
      ) => {
        // Only a client of the open transaction has a connection to read on.
        if (world.isPoolFull && openTransactions > 0 && !tx?.post)
          throw new Error('Timed out waiting for a database connection');
        return world.balance;
      },
    } as unknown as CreditsUtilsService),
    config,
    new TikTokBookingAudienceService(prisma, logger, tiktok.moduleRef),
  );
  const persistence = new PostGroupPersistenceService(
    prisma,
    contract,
    readiness,
  );
  const postLifecycleService = new PostLifecycleService(prisma, logger, {
    afterCommit: async () => {},
    recordInTransaction: async (_tx: unknown, alert: RecordActivityInput) => {
      alerts.push(alert);
      return {
        commit: { activities: [], inbox: [], pendingDeliveryIds: [] },
      };
    },
  } as unknown as ActivityRecorderService);
  const publishApprovalsService = new PublishApprovalsService(
    prisma,
    new AgentArtifactReferenceService(prisma, logger),
    logger,
    undefined,
    {
      assertPostPublishable: ({ postId }: { postId: string }) =>
        world.onPolicyCheck(row('post', postId)),
    } as unknown as IPublishApprovalHold,
  );
  const service = new PostGroupsService(
    prisma,
    logger,
    {
      enqueue: async (job: Row) => {
        world.onEnqueue(job);
        jobs.push(job);
      },
    } as unknown as ScheduledPostWorkflowQueueService,
    postLifecycleService,
    publishApprovalsService,
    persistence,
    contract,
    readiness,
    new PostGroupIdempotencyService(persistence),
  );

  const batch = new PostGroupBatchService(
    prisma,
    logger,
    contract,
    persistence,
    readiness,
    service,
    { isEnabled: false } as unknown as AuthorizedMediaUrlService,
  );

  tables.insert('organization', { id: ORG, slug: 'acme', userId: 'owner-1' });
  tables.insert('subscription', {
    organizationId: ORG,
    status: SubscriptionStatus.ACTIVE,
  });
  tables.insert('role', { id: 'role-1', key: MemberRole.CREATOR });
  tables.insert('member', {
    id: 'member-1',
    isActive: true,
    organizationId: ORG,
    roleId: 'role-1',
    userId: MEMBER,
  });
  // The brands this member may publish to on Genfeed Cloud.
  tables.insert('memberBrand', {
    id: 'brand-1',
    memberId: 'member-1',
    organizationId: ORG,
  });
  tables.insert('brand', { id: 'brand-1', organizationId: ORG, slug: 'main' });
  /** Connects a channel whose token works until September 2026. */
  const connect = (id: string, columns: Row = {}): Row =>
    tables.insert('credential', {
      accessToken: 'access-token-value',
      accessTokenExpiry: new Date('2026-09-01T00:00:00.000Z'),
      brandId: 'brand-1',
      id,
      isConnected: true,
      organizationId: ORG,
      platform: CredentialPlatform.TWITTER,
      ...columns,
    });
  connect('cred-x');

  return {
    alerts,
    batch,
    connect,
    isInTransaction: () => openTransactions > 0,
    jobs,
    logger,
    postLifecycleService,
    prisma,
    publishApprovalsService,
    row,
    /** The rows of a table, oldest first. */
    rows: (table: string): readonly Row[] => tables.table(table),
    seed: tables.insert,
    service,
    /** What TikTok answers for each account; an account it lacks is unreachable. */
    tiktok,
    world,
  };
}

export type PostGroupsWorld = ReturnType<typeof createPostGroupsWorld>;

/** The posts with an approval to publish that still counts. */
export const approvedPosts = (world: PostGroupsWorld) =>
  world
    .rows('publishApproval')
    .filter(({ status }) => status === PublishApprovalStatus.APPROVED)
    .map(({ postId }) => postId);
