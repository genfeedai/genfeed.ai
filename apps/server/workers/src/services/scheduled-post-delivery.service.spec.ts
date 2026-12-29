import { CredentialPublishingReadinessService } from '@api/collections/credentials/services/credential-publishing-readiness.service';
import { PublishingQuotaTierService } from '@api/collections/organization-settings/services/publishing-quota-tier.service';
import type { PostEntity } from '@api/collections/posts/entities/post.entity';
import {
  SCHEDULED_POST_ACTION_IDS,
  type ScheduledPostWorkflowSource,
} from '@api/collections/posts/services/scheduled-post-workflow-definition';
import { PublishingProviderSetupService } from '@api/collections/publishing-setup/services/publishing-provider-setup.service';
import { XPostingBillingGate } from '@api/common/subscriptions/x-posting-billing-gate.service';
import {
  type IPublisher,
  type PublishContext,
  type PublishResult,
  TIKTOK_APP_HANDOFF_SETTING,
  WORKFLOW_APPROVED_SCHEDULE_SETTING,
} from '@api/index';
import { PostLifecycleService } from '@api/post-lifecycle/post-lifecycle.service';
import type { RecordActivityInput } from '@api/services/activity-recording/activity-recording.types';
import { BRAND_POLICY_CHECK_UNAVAILABLE_MESSAGE } from '@api/services/brand-publish-policy/brand-policy-check.constants';
import { BeehiivProviderError } from '@api/services/integrations/beehiiv/errors/beehiiv-provider.error';
import { BeehiivPublisherService } from '@api/services/integrations/publishers/beehiiv-publisher.service';
import { GhostPublisherService } from '@api/services/integrations/publishers/ghost-publisher.service';
import { LinkedInPublisherService } from '@api/services/integrations/publishers/linkedin-publisher.service';
import { MastodonPublisherService } from '@api/services/integrations/publishers/mastodon-publisher.service';
import { ShopifyPublisherService } from '@api/services/integrations/publishers/shopify-publisher.service';
import { ThreadsPublisherService } from '@api/services/integrations/publishers/threads-publisher.service';
import { TwitterPublisherService } from '@api/services/integrations/publishers/twitter-publisher.service';
import { WordpressPublisherService } from '@api/services/integrations/publishers/wordpress-publisher.service';
import { MediaReadinessService } from '@api/services/media-readiness/media-readiness.service';
import { QuotaService } from '@api/services/quota/quota.service';
import { ReplyPostWatchService } from '@api/services/reply-bot/reply-post-watch.service';
import {
  createInMemoryPrisma,
  createInMemoryTables,
  type Row,
} from '@api/shared/testing/in-memory-tables';
import { getActionDefinition } from '@genfeedai/actions';
import {
  ActivityKey,
  CredentialPlatform,
  IngredientCategory,
  IngredientStatus,
  PostCategory,
  PostVisibility,
  PublishErrorKind,
  ReleaseStatus,
  TargetExecutionState,
} from '@genfeedai/contracts';
import { CHANNEL_VIDEO_GENERATION_SOURCE } from '@genfeedai/contracts/constants/channel-video.constant';
import { PublishError } from '@genfeedai/contracts/interfaces';
import { compileActionContract } from '@genfeedai/workflows/engine';
import { publishRecovery } from '@helpers/publisher/publish-recovery.helper';
import { createMockLogger } from '@libs/logger/logger.mock';
import { EncryptionUtil } from '@libs/utils/encryption/encryption.util';
import {
  SCHEDULED_POST_MISSED_CODE,
  SCHEDULED_POST_MISSED_MESSAGE,
  SCHEDULED_POST_RELEASE_UNAVAILABLE_MESSAGE,
} from '@workers/services/scheduled-post.constants';
import { ScheduledPostChannelRecoveryService } from '@workers/services/scheduled-post-channel-recovery.service';
import { ScheduledPostDeliveryService } from '@workers/services/scheduled-post-delivery.service';
import { ScheduledPostFailureService } from '@workers/services/scheduled-post-failure.service';
import { retryPolicyCheck } from '@workers/services/scheduled-post-policy-check';
import {
  PROVIDER_PUBLISH_ATTEMPT_LEASE_MS,
  PROVIDER_PUBLISH_LEASE_RENEWAL_MS,
} from '@workers/services/scheduled-post-provider-receipt.util';
import { ScheduledPostPublishFollowUps } from '@workers/services/scheduled-post-publish-follow-ups';
import { ScheduledPostXBilling } from '@workers/services/scheduled-post-x-billing';
import { SchedulerPublishStateService } from '@workers/services/scheduler-publish-state.service';
import { of } from 'rxjs';

const reports = vi.hoisted((): Array<{ hint: unknown; message: string }> => []);
vi.mock('@sentry/nestjs', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@sentry/nestjs')>()),
  captureException: (error: Error, hint: unknown) =>
    reports.push({ hint, message: error.message }),
  captureMessage: (message: string, hint: unknown) =>
    reports.push({ hint, message }),
}));

const ORG = 'org-1';
const { CANCELLED, FAILED, PUBLISHED, PUBLISHING, SCHEDULED } =
  TargetExecutionState;
const { BEEHIIV, DEV_TO, INSTAGRAM, THREADS, TIKTOK, TWITTER, YOUTUBE } =
  CredentialPlatform;
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const LINK = 'https://genfeed.ai/drop';
const ago = (ms: number) => new Date(Date.now() - ms);

const RELATIONS = {
  credential: { brand: { from: 'brandId', table: 'brand', to: 'id' } },
  organization: {
    creditTransactions: {
      from: 'id',
      isMany: true,
      table: 'creditTransaction',
      to: 'organizationId',
    },
    settings: {
      from: 'id',
      table: 'organizationSetting',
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
    campaign: { from: 'campaignId', table: 'campaign', to: 'id' },
    children: { from: 'id', isMany: true, table: 'post', to: 'parentId' },
    credential: { from: 'credentialId', table: 'credential', to: 'id' },
    ingredientLinks: {
      from: 'id',
      isMany: true,
      table: 'postIngredient',
      to: 'postId',
    },
    organization: { from: 'organizationId', table: 'organization', to: 'id' },
    parent: { from: 'parentId', table: 'post', to: 'id' },
  },
  postIngredient: {
    ingredient: { from: 'ingredientId', table: 'ingredient', to: 'id' },
  },
} as const;

/** What the platform answers when it took the post. */
const live = (
  platform: string,
  overrides: Partial<PublishResult> = {},
): PublishResult => ({
  executionState: PUBLISHED,
  externalId: 'live-1',
  platform,
  success: true,
  url: 'https://example.com/live-1',
  ...overrides,
});

/** What a publisher answers when the platform refused the post. */
const refused = (overrides: Partial<PublishResult> = {}): PublishResult => ({
  error: 'Provider said no',
  executionState: FAILED,
  externalId: null,
  platform: TWITTER,
  success: false,
  url: '',
  ...overrides,
});

const providerError = (
  kind: PublishErrorKind,
  message = 'Provider said no',
  options?: ConstructorParameters<typeof PublishError>[2],
) => new PublishError(kind, message, options);
const timeout = () =>
  providerError(PublishErrorKind.OUTCOME_UNKNOWN, 'ETIMEDOUT');

/**
 * One organization with one connected channel. The delivery, its gates (channel
 * readiness, quota, wallet, target, media, breakout fence), the attempt
 * receipts, the post lifecycle, the release roll-up and the follow-ups are the
 * real services on in-memory tables. The platform, the wallet, the token
 * refresh, the notice outbox, the webhooks and the queue are fakes that keep
 * what they receive.
 */
function createWorld(platform: CredentialPlatform = TWITTER) {
  const tables = createInMemoryTables({
    relations: RELATIONS,
    unique: {
      postProviderPublishReceipt: ['organizationId', 'postId', 'occurrenceKey'],
      postPublishFinalization: ['organizationId', 'postId'],
    },
  });
  const sent: PublishContext[] = [];
  const replies: Array<{ id: string; text: unknown; to: string }> = [];
  const checks: Array<{ context: PublishContext; since: Date }> = [];
  const charges: Row[] = [];
  const notices: RecordActivityInput[] = [];
  const webhooks: Row[] = [];
  const jobs: Row[] = [];
  const refreshes: string[] = [];
  const world = {
    balance: 1000,
    /** Runs before each query, as `post.findFirst`; throw to make it fail. */
    onQuery: (_statement: string, _args: Row): void => {},
    onCharge: () => {},
    onNotice: () => {},
    onQueue: () => {},
    /** What the platform does with a post. */
    onPublish: async (_context: PublishContext): Promise<PublishResult> =>
      live(platform),
    onReplies: async () => {},
    /** Measures a media file. */
    onProbe: async (): Promise<Row> => {
      throw new Error('files service unreachable');
    },
    /** Whether the platform still accepts a new token for the channel. */
    canRefresh: true,
  };

  const prisma = createInMemoryPrisma(tables, {
    methods: { $executeRaw: async () => 0, $queryRaw: async () => [] },
    onQuery: (statement, args) => world.onQuery(statement, args),
  }) as never;
  const reader = createInMemoryPrisma(tables) as Record<
    string,
    ReturnType<typeof tables.model>
  >;
  const publisher: Partial<IPublisher> = {
    platform,
    publish: async (context) => {
      sent.push(structuredClone(context));
      return world.onPublish(context);
    },
    publishThreadChildren: async (_context, children, parentExternalId) => {
      await world.onReplies();
      for (const child of children) {
        replies.push({
          id: String(child.id),
          text: child.description,
          to: parentExternalId,
        });
        Object.assign(row('post', String(child.id)), {
          targetExecutionState: PUBLISHED,
        });
      }
    },
    supportsThreads: true,
  };
  const publishers = new Map<string, Partial<IPublisher>>([
    [platform, publisher],
  ]);
  const row = (table: string, id: string): Row => {
    const found = tables.table(table).find((candidate) => candidate.id === id);
    if (!found) throw new Error(`No ${table} ${id}`);
    return found;
  };

  const logger = createMockLogger();
  const store = (name: string) => {
    const findOne = async (where: Row) => {
      world.onQuery(`${name} store`, where);
      return reader[name].findFirst({ where });
    };
    return {
      findOne,
      findOneSelect: findOne,
      patch: async (id: string, data: Row) =>
        reader[name].update({ data, where: { id } }),
    };
  };
  const credentials = store('credential') as never;
  const organizations = store('organization') as never;
  const config = {
    get: (key: string) =>
      /UR[IL]$/.test(key) ? 'https://app.genfeed.ai' : 'configured',
  } as never;
  const services: Record<string, unknown> = {
    OrganizationPaidAccessService: {
      isSubscriptionGatedFresh: async () => false,
    },
    PostsService: {
      count: async (organizationId: string, where: Row) =>
        reader.post.count({
          where: { ...where, isDeleted: false, organizationId },
        }),
    },
    PrismaService: prisma,
  };
  const moduleRef = {
    get: (token: { name: string }) => services[token.name],
  } as never;
  const wallet = {
    getOrganizationCreditsBalance: async () => world.balance,
    deductCreditsFromOrganization: async (
      organizationId: string,
      userId: string,
      amount: number,
      description: string,
      _source: string,
      options: Row,
    ) => {
      world.onCharge();
      const { brandId, idempotencyKey } = options;
      if (charges.some((charge) => charge.idempotencyKey === idempotencyKey))
        return;
      charges.push({
        amount,
        brandId,
        description,
        idempotencyKey,
        organizationId,
        userId,
      });
      world.balance -= amount;
    },
  } as never;
  const outbox = {
    record: async (notice: RecordActivityInput) => {
      world.onNotice();
      const key = notice.alert?.deduplicationKey;
      if (key && notices.some(({ alert }) => alert?.deduplicationKey === key))
        return;
      notices.push(notice);
    },
  } as never;
  const queue = {
    queueSystemWorkflow: async (job: Row, jobId: string) => {
      world.onQueue();
      jobs.push({ ...job, jobId });
    },
  } as never;
  const actions = new Map<string, (request: Row) => Promise<PublishResult>>();
  const runner = {
    registerAction: (
      id: string,
      action: (request: Row) => Promise<PublishResult>,
    ) => actions.set(id, action),
  } as never;

  const state = new SchedulerPublishStateService(
    prisma,
    logger,
    new PostLifecycleService(prisma, logger),
  );
  const failures = new ScheduledPostFailureService(logger, outbox, state);
  const xBilling = new ScheduledPostXBilling(
    logger,
    new XPostingBillingGate(wallet),
    wallet,
    prisma,
    config,
  );
  const service = new ScheduledPostDeliveryService(
    logger,
    failures,
    credentials,
    organizations,
    new QuotaService(
      credentials,
      organizations,
      store('organizationSetting') as never,
      new PublishingQuotaTierService(moduleRef, logger),
      moduleRef,
      logger,
    ),
    {
      getPublisher: (wanted: string) => publishers.get(wanted) ?? null,
    } as never,
    runner,
    new ScheduledPostPublishFollowUps(
      logger,
      prisma,
      failures,
      new ReplyPostWatchService(
        {} as never,
        {} as never,
        runner,
        queue,
        {} as never,
      ),
      {
        emitPostFailed: async ({ post, ...event }: Row) => {
          webhooks.push({ ...event, event: 'failed', id: (post as Row).id });
        },
        emitPostPublished: async ({ post, ...event }: Row) => {
          webhooks.push({ ...event, event: 'published', id: (post as Row).id });
        },
      } as never,
      xBilling,
    ),
    state,
    xBilling,
    new CredentialPublishingReadinessService(
      new PublishingProviderSetupService(config),
      moduleRef,
      prisma,
    ),
    prisma,
    new MediaReadinessService(
      prisma,
      { probeMediaFromUrl: () => world.onProbe() } as never,
      logger,
      { isEnabled: false } as never,
    ),
    queue,
    new ScheduledPostChannelRecoveryService(
      logger,
      credentials,
      {
        refreshCredential: async ({ id }: { id: string }) => {
          refreshes.push(id);
          return { success: world.canRefresh };
        },
      } as never,
      outbox,
    ),
  );
  service.onModuleInit();

  tables.insert('user', { id: 'user-1' });
  tables.insert('brand', {
    id: 'brand-1',
    isActive: true,
    organizationId: ORG,
  });
  const organization = tables.insert('organization', {
    id: ORG,
    slug: 'acme',
    userId: 'user-1',
  });
  const settings = tables.insert('organizationSetting', {
    isLinkTrackingEnabled: false,
    organizationId: ORG,
  });
  const channel = tables.insert('credential', {
    accessToken: 'token',
    accessTokenSecret: 'secret',
    brandId: 'brand-1',
    externalHandle: '@brand',
    externalId: 'account-1',
    grantedScopes: [],
    id: 'cred-1',
    isConnected: true,
    organizationId: ORG,
    platform: platform.toUpperCase(),
    refreshToken: 'refresh',
    userId: 'user-1',
  });
  const insertPost = (id: string, columns: Row) =>
    tables.insert('post', {
      brandId: 'brand-1',
      breakoutOutputId: null,
      category: PostCategory.TEXT,
      credentialId: 'cred-1',
      externalId: null,
      format: 'standard',
      groupId: null,
      id,
      lastAttemptAt: null,
      order: 0,
      organizationId: ORG,
      parentId: null,
      platform,
      publicationDate: null,
      publishApprovalId: null,
      publishedAt: null,
      retryCount: 0,
      reviewVersionPinId: 'pin-1',
      scheduledDate: ago(MINUTE),
      targetError: null,
      targetExecutionState: SCHEDULED,
      targetSettings: {},
      url: null,
      userId: 'user-1',
      visibility: PostVisibility.PUBLIC,
      workflowExecutionId: null,
      ...columns,
    });

  return Object.assign(world, {
    addMedia: (postId: string, id: string, columns: Row = {}) => {
      tables.insert('ingredient', {
        category: IngredientCategory.VIDEO,
        cdnUrl: `https://cdn.example.com/${id}`,
        id,
        organizationId: ORG,
        status: 'GENERATED',
        ...columns,
      });
      tables.insert('postIngredient', {
        ingredientId: id,
        position: tables.table('postIngredient').length,
        postId,
      });
    },
    addPost: (columns: Row = {}) =>
      insertPost('post-1', {
        description: 'Scheduled post caption',
        ...columns,
      }),
    addReply: (id: string, columns: Row = {}) =>
      insertPost(id, {
        description: `Text of ${id}`,
        order: tables.table('post').length,
        parentId: 'post-1',
        ...columns,
      }),
    channel,
    charges,
    checks,
    credentials,
    /** A run that claimed the post delivers it. */
    deliver: async (
      source: ScheduledPostWorkflowSource = 'scheduled_sweep',
      executionId = 'execution-1',
      claim: Row = { isAlreadyPublished: false },
    ): Promise<PublishResult> => {
      const claimed = row('post', 'post-1');
      if (claimed.externalId === null)
        claimed.workflowExecutionId = executionId;
      const action = actions.get(SCHEDULED_POST_ACTION_IDS.DELIVER);
      if (!action) throw new Error('The delivery action is not registered');
      return action({
        input: {
          claim,
          request: { organizationId: ORG, postId: 'post-1', source },
        },
        provenance: { executionId, workflowId: 'w', workflowLabel: 'w' },
      });
    },
    /** The states a post went through, in order. */
    history: (id = 'post-1') =>
      tables
        .table('activity')
        .filter(({ entityId }) => entityId === id)
        .map(({ data }) => (typeof data === 'string' ? JSON.parse(data) : data))
        .map(({ to }) => to),
    insert: tables.insert,
    jobs,
    retryPolicyCheck: (post: PostEntity, error: Error) =>
      retryPolicyCheck(
        { delivery: service, failures, logger, prisma: prisma as never },
        post,
        error,
      ),
    /** The post the way the steps before the delivery load it. */
    loaded: async () =>
      ({
        ...(await reader.post.findFirst({
          include: { children: true },
          where: { id: 'post-1' },
        })),
        ingredients: [],
      }) as unknown as PostEntity,
    logger,
    notices,
    organization,
    /** Runs `action` once, right before the first such query. */
    before: (
      statement: string,
      action: () => void,
      isWanted = (_args: Row) => true,
    ) => {
      let isDone = false;
      world.onQuery = (query, args) => {
        if (isDone || query !== statement || !isWanted(args)) return;
        isDone = true;
        action();
      };
    },
    breakQuery: (statement: string, isBroken = (_args: Row) => true) => {
      world.onQuery = (query, args) => {
        if (query === statement && isBroken(args))
          throw new Error(`${statement} unavailable`);
      };
    },
    publisher,
    publishers,
    /** The only attempt receipt. */
    receipt: () => {
      const [receipt, ...others] = tables.table('postProviderPublishReceipt');
      expect(others).toEqual([]);
      return receipt;
    },
    refreshes,
    replies,
    row,
    sent,
    service,
    settings,
    table: tables.table,
    /** What the platform answers about an earlier send. */
    verifies: (answer: () => Promise<PublishResult | null>) => {
      publisher.verifyPublished = async (context, since) => {
        checks.push({ context, since });
        return answer();
      };
    },
    webhooks,
  });
}
type World = ReturnType<typeof createWorld>;

const absent = async () => null;
const cannotTell = async () => {
  throw new Error('provider 503');
};

/**
 * Leaves the receipt a run writes when it calls the platform, in the given
 * state. The run itself is the real one: only the platform's answer is lost.
 */
async function leaveReceipt(world: World, columns: Row) {
  const post = world.row('post', 'post-1');
  const before = structuredClone(post);
  const { onPublish } = world;
  world.onPublish = async () => {
    throw timeout();
  };
  await world.deliver('scheduled_sweep', 'execution-0');
  world.onPublish = onPublish;
  Object.assign(post, before);
  Object.assign(world.receipt(), {
    attemptStartedAt: ago(HOUR),
    leaseRenewedAt: ago(HOUR),
    ...columns,
  });
  for (const kept of [world.sent, world.webhooks, world.notices, world.jobs])
    kept.length = 0;
  world.table('activity').length = 0;
}
const leaveUnconfirmed = (world: World, columns: Row = {}) =>
  leaveReceipt(world, { status: 'uncertain', ...columns });
const leaveAccepted = (world: World) =>
  leaveReceipt(world, {
    externalId: 'live-1',
    result: live(TWITTER),
    status: 'accepted',
  });
const leaveInFlight = (world: World, workflowExecutionId = 'other-run') =>
  leaveReceipt(world, {
    leaseRenewedAt: new Date(),
    status: 'attempting',
    workflowExecutionId,
  });

const takeOver = (world: World) => {
  world.receipt().attemptToken = 'taken-over';
};
/** Another run takes the attempt between the last check and the FAILED write. */
const takeOverAtFailure = (world: World) =>
  world.before(
    'postProviderPublishReceipt.updateMany',
    () => takeOver(world),
    ({ where }) => Boolean((where as Row).leaseRenewedAt),
  );
/** An overdue post is refused before the call, so its receipt is dated by hand. */
async function leaveUnconfirmedOverdue(world: World, attemptStartedAt: Date) {
  const post = world.row('post', 'post-1');
  const { groupId } = post;
  post.groupId = null;
  await leaveUnconfirmed(world, { attemptStartedAt });
  post.groupId = groupId;
}

/** The post ended FAILED for good, and its owner and webhooks were told once. */
function expectFailed(
  world: World,
  code: string,
  message: unknown,
  isRetryable = false,
) {
  expect(world.row('post', 'post-1')).toMatchObject({
    externalId: null,
    publishedAt: null,
    targetError: { code, isRetryable, message },
    targetExecutionState: FAILED,
  });
  expect(world.webhooks).toEqual([
    expect.objectContaining({
      errorMessage: message,
      event: 'failed',
      id: 'post-1',
    }),
  ]);
}

const expectUntold = (world: World) => {
  expect(world.webhooks).toEqual([]);
  expect(world.notices).toEqual([]);
};

/** A measured video every platform here accepts. */
const goodVideo = (overrides: Row = {}): Row => ({
  audioCodec: 'aac',
  container: 'mp4',
  durationSeconds: 15,
  frameRate: 30,
  height: 1280,
  kind: 'video',
  probedAt: '2026-12-01T10:00:00.000Z',
  sizeBytes: 5_000_000,
  videoBitrate: 4_000_000,
  videoCodec: 'h264',
  width: 720,
  ...overrides,
});

const IN_FLIGHT = 'Another delivery is publishing this post occurrence.';
const UNAVAILABLE = 'Provider publish attempt state is unavailable.';

describe('ScheduledPostDeliveryService', () => {
  beforeEach(() => {
    // The payment rules differ between cloud and self-hosted.
    vi.stubEnv('GENFEED_CLOUD', 'false');
    reports.length = 0;
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  describe('sending a post', () => {
    it('sends it once, stores where it is live and tells the webhooks', async () => {
      const world = createWorld();
      const post = world.addPost({ retryCount: 1, targetError: { code: 'x' } });
      world.onPublish = async () =>
        live(TWITTER, { externalShortcode: 'short-1' });

      const result = await world.deliver();

      expect(result).toMatchObject({ externalId: 'live-1', success: true });
      expect(world.sent).toHaveLength(1);
      expect(world.sent[0]).toMatchObject({
        brandId: 'brand-1',
        credential: { id: 'cred-1' },
        organizationId: ORG,
        post: { description: 'Scheduled post caption' },
        postId: 'post-1',
        visibility: PostVisibility.PUBLIC,
      });
      expect(post).toMatchObject({
        externalId: 'live-1',
        externalShortcode: 'short-1',
        lastAttemptAt: expect.any(Date),
        publicationDate: expect.any(Date),
        publishedAt: expect.any(Date),
        targetError: null,
        targetExecutionState: PUBLISHED,
        url: 'https://example.com/live-1',
        workflowExecutionId: 'execution-1',
      });
      expect(world.history()).toEqual([PUBLISHING, PUBLISHED]);
      expect(world.webhooks).toEqual([
        {
          event: 'published',
          externalProviderId: 'live-1',
          externalShortcode: 'short-1',
          id: 'post-1',
          platform: TWITTER,
          url: 'https://example.com/live-1',
        },
      ]);
      expect(world.receipt()).toMatchObject({
        externalId: 'live-1',
        organizationId: ORG,
        persistedAt: expect.any(Date),
        postId: 'post-1',
        result: { externalId: 'live-1' },
        status: 'accepted',
        workflowExecutionId: 'execution-1',
      });
      expect(world.notices).toEqual([]);
    });

    it('is on record as publishing, with its attempt reserved, when the platform is called', async () => {
      const world = createWorld();
      const post = world.addPost();
      const seen: Row[] = [];
      world.onPublish = async () => {
        seen.push(structuredClone(post), structuredClone(world.receipt()));
        return live(TWITTER);
      };

      await world.deliver();

      expect(seen).toMatchObject([
        { targetExecutionState: PUBLISHING },
        { status: 'attempting', workflowExecutionId: 'execution-1' },
      ]);
    });

    it('gives back the stored result when the claim found it already published', async () => {
      const world = createWorld();
      world.addPost();

      const result = await world.deliver('scheduled_sweep', 'execution-1', {
        isAlreadyPublished: true,
        publishedResult: live(TWITTER),
      });

      expect(result).toEqual(live(TWITTER));
      expect(world.sent).toEqual([]);
      expect(world.history()).toEqual([]);
    });

    it.each([
      ['was cancelled', { targetExecutionState: CANCELLED }],
      ['was deleted', { isDeleted: true }],
      ['belongs to another organization', { organizationId: 'org-2' }],
      ['is a reply', { parentId: 'post-0' }],
    ])('refuses a post that %s', async (_name, columns) => {
      const world = createWorld();
      world.addPost(columns);

      await expect(world.deliver()).rejects.toThrow('no longer publishable');

      expect(world.sent).toEqual([]);
    });

    it('sends nothing for a release that was deleted', async () => {
      const world = createWorld();
      world.insert('postGroup', {
        id: 'release-1',
        isDeleted: true,
        organizationId: ORG,
      });
      const post = world.addPost({ groupId: 'release-1' });

      await expect(world.deliver()).rejects.toThrow(
        SCHEDULED_POST_RELEASE_UNAVAILABLE_MESSAGE,
      );

      expect(world.sent).toEqual([]);
      expect(post.targetExecutionState).toBe(SCHEDULED);
    });

    it('publishes the release with its only post', async () => {
      const world = createWorld();
      const release = world.insert('postGroup', {
        id: 'release-1',
        organizationId: ORG,
        publishedAt: null,
        statusTransitions: [],
      });
      world.addPost({ groupId: 'release-1' });

      await world.deliver();

      expect(release.publishedAt).toBeInstanceOf(Date);
      expect((release.statusTransitions as Row[]).map(({ to }) => to)).toEqual([
        ReleaseStatus.PUBLISHING,
        ReleaseStatus.PUBLISHED,
      ]);
    });

    it('stores a post the platform took without naming it', async () => {
      const world = createWorld();
      const post = world.addPost();
      world.onPublish = async () =>
        live(TWITTER, { externalId: null, url: '' });

      await world.deliver();

      expect(post).toMatchObject({
        externalId: null,
        targetExecutionState: PUBLISHED,
        url: null,
      });
      expect(world.charges).toEqual([]);
    });

    it('keeps a post publishing while the platform still processes it', async () => {
      const world = createWorld();
      const post = world.addPost();
      world.onPublish = async () =>
        live(TWITTER, { executionState: PUBLISHING, url: '' });

      const result = await world.deliver();

      expect(result).toMatchObject({
        executionState: PUBLISHING,
        success: true,
      });
      expect(post).toMatchObject({
        externalId: 'live-1',
        publishedAt: null,
        targetError: null,
        targetExecutionState: PUBLISHING,
        workflowExecutionId: 'execution-1',
      });
      expect(world.receipt().status).toBe('accepted');
      expect(world.webhooks).toEqual([]);
      expect(world.charges).toEqual([]);
    });

    it.each([
      [PostVisibility.PUBLIC, 1],
      [PostVisibility.PRIVATE, 0],
      [PostVisibility.UNLISTED, 0],
    ])(
      'stores a %s post and keeps %i public publication record',
      async (visibility, records) => {
        const world = createWorld(YOUTUBE);
        const post = world.addPost({
          category: PostCategory.VIDEO,
          visibility,
        });
        world.addMedia('post-1', 'video-1', { mediaProbe: goodVideo() });

        await world.deliver('publish_now');

        expect(world.sent[0].visibility).toBe(visibility);
        expect(post).toMatchObject({
          targetExecutionState: PUBLISHED,
          visibility,
        });
        expect(world.table('postPublishFinalization')).toHaveLength(records);
      },
    );

    it('records what a public post was published as', async () => {
      const world = createWorld();
      world.addPost();

      await world.deliver();

      expect(world.table('postPublishFinalization')).toMatchObject([
        { organizationId: ORG, postId: 'post-1', result: live(TWITTER) },
      ]);
    });

    it('stores the narrower audience the platform applied', async () => {
      const world = createWorld(YOUTUBE);
      const post = world.addPost({ category: PostCategory.VIDEO });
      world.addMedia('post-1', 'video-1', { mediaProbe: goodVideo() });
      world.onPublish = async () =>
        live(YOUTUBE, { visibility: PostVisibility.PRIVATE });

      await world.deliver();

      expect(post.visibility).toBe(PostVisibility.PRIVATE);
      expect(world.table('postPublishFinalization')).toEqual([]);
    });

    it('refreshes what the channel taught and watches the replies on X', async () => {
      const world = createWorld();
      world.addPost();

      await world.deliver();

      expect(world.jobs).toContainEqual(
        expect.objectContaining({
          inputValues: { credentialId: 'cred-1' },
          organizationId: ORG,
          source: 'publication-learning-refresh',
        }),
      );
      expect(world.jobs).toContainEqual(
        expect.objectContaining({
          inputValues: {
            request: expect.objectContaining({
              brandId: 'brand-1',
              platform: 'twitter',
              postId: 'live-1',
            }),
          },
          source: 'reply-post-watch-series',
        }),
      );
    });

    it('does not watch the replies on a platform without that watch', async () => {
      const world = createWorld(THREADS);
      world.addPost();

      await world.deliver();

      expect(world.row('post', 'post-1').targetExecutionState).toBe(PUBLISHED);
      expect(
        world.jobs.filter(({ source }) => source === 'reply-post-watch-series'),
      ).toEqual([]);
    });

    it('keeps the post published when the queue is down', async () => {
      const world = createWorld();
      const post = world.addPost();
      world.onQueue = () => {
        throw new Error('Redis unavailable');
      };

      expect(await world.deliver()).toEqual(live(TWITTER));

      expect(post.targetExecutionState).toBe(PUBLISHED);
    });

    it('sends a video that was stored as a text post as a video', async () => {
      const world = createWorld(YOUTUBE);
      const post = world.addPost();
      world.addMedia('post-1', 'video-1', { mediaProbe: goodVideo() });

      await world.deliver();

      expect(world.sent).toMatchObject([
        { post: { category: PostCategory.VIDEO } },
      ]);
      expect(post).toMatchObject({
        category: PostCategory.VIDEO,
        targetExecutionState: PUBLISHED,
      });
    });
  });

  describe('platform settings of a send', () => {
    it.each([
      ['scheduled_sweep', true],
      ['publish_now', false],
    ] as const)(
      'from %s names the approved time to Beehiiv: %s',
      async (source, isNamed) => {
        const world = createWorld(BEEHIIV);
        const post = world.addPost();

        await world.deliver(source);

        expect(
          world.sent[0].settings?.[WORKFLOW_APPROVED_SCHEDULE_SETTING],
        ).toBe(
          isNamed ? (post.scheduledDate as Date).toISOString() : undefined,
        );
      },
    );

    it.each([
      ['tiktok_app', {}, true],
      ['scheduled_sweep', { deliveryMode: 'tiktok_app' }, true],
      ['scheduled_sweep', {}, false],
    ] as const)(
      'from %s with %j hands a TikTok video to the app: %s',
      async (source, settings, isHandoff) => {
        const world = createWorld(TIKTOK);
        world.addPost({
          category: PostCategory.VIDEO,
          targetSettings: {
            ...settings,
            musicUsageAccepted: true,
            privacyLevel: 'public',
          },
        });
        world.addMedia('post-1', 'video-1', { mediaProbe: goodVideo() });
        world.onPublish = async () =>
          live(TIKTOK, { executionState: PUBLISHING });

        await world.deliver(source);

        expect(world.sent).toHaveLength(1);
        expect(
          world.sent[0].settings?.[TIKTOK_APP_HANDOFF_SETTING] === true,
        ).toBe(isHandoff);
      },
    );
  });

  describe('a draft made on the platform', () => {
    const draft = (platform: string) => async () =>
      live(platform, { isProviderDraft: true });

    it('is stored without a publication date and announced to nobody', async () => {
      const world = createWorld(BEEHIIV);
      const post = world.addPost({
        targetSettings: { providerStatus: 'draft' },
      });
      world.onPublish = draft(BEEHIIV);

      await world.deliver('publish_now');

      expect(post).toMatchObject({
        externalId: 'live-1',
        publicationDate: null,
        publishedAt: null,
        targetExecutionState: PUBLISHED,
      });
      expect(world.webhooks).toEqual([]);
      expect(world.table('postPublishFinalization')).toEqual([]);
    });

    it('is never sent again by a later run', async () => {
      const world = createWorld(DEV_TO);
      world.addPost({ targetSettings: { saveAsDraft: true } });
      world.onPublish = draft(DEV_TO);
      await world.deliver();

      await expect(
        world.deliver('scheduled_sweep', 'execution-2'),
      ).rejects.toThrow('no longer publishable');

      expect(world.sent).toHaveLength(1);
    });

    it('keeps its replies waiting', async () => {
      const world = createWorld();
      world.addPost();
      const reply = world.addReply('reply-1');
      world.onPublish = draft(TWITTER);

      await world.deliver();

      expect(world.replies).toEqual([]);
      expect(reply.targetExecutionState).toBe(SCHEDULED);
      expect(world.charges).toEqual([]);
    });
  });

  describe('a post that may not be sent', () => {
    it.each<
      [string, string, unknown, CredentialPlatform, (world: World) => void]
    >([
      [
        'the channel was removed',
        'credential_not_found',
        'Credential not found',
        TWITTER,
        ({ channel }) => {
          channel.isDeleted = true;
        },
      ],
      [
        'the channel belongs to another organization',
        'credential_not_found',
        'Credential not found',
        TWITTER,
        ({ channel }) => {
          channel.organizationId = 'org-2';
        },
      ],
      [
        'the organization was deleted',
        'organization_not_found',
        'Organization not found',
        TWITTER,
        ({ organization }) => {
          organization.isDeleted = true;
        },
      ],
      [
        'the channel is gone when its state is read',
        'channel_not_ready',
        'Channel is not ready to publish',
        TWITTER,
        (world) =>
          world.before('credential.findMany', () => {
            world.channel.isDeleted = true;
          }),
      ],
      [
        'the daily quota is used up',
        'quota_exceeded',
        'Quota exceeded',
        TWITTER,
        (world) => {
          world.settings.quotaTwitter = 1;
          world.addReply('earlier-post', {
            parentId: null,
            targetExecutionState: PUBLISHED,
          });
        },
      ],
      [
        'the wallet cannot pay for a post on X',
        'x_posting_insufficient_credits',
        expect.stringMatching(
          /Not enough credits.*https:\/\/app\.genfeed\.ai\/agent\?settings=organization%2Fcredits/s,
        ),
        TWITTER,
        (world) => {
          world.balance = 2;
        },
      ],
      [
        'the platform has no publisher',
        'unsupported_platform',
        'Unsupported platform',
        TWITTER,
        ({ publishers }) => publishers.clear(),
      ],
      [
        'the platform needs a video',
        'channel_target_invalid',
        'YouTube requires at least 1 media item(s).',
        YOUTUBE,
        () => {},
      ],
      [
        'YouTube image posts are off',
        'channel_target_invalid',
        'YouTube image posts are off until Google opens them to Genfeed. Post a video instead.',
        YOUTUBE,
        (world) => {
          Object.assign(world.row('post', 'post-1'), {
            category: PostCategory.IMAGE,
            targetSettings: { privacyStatus: 'public' },
          });
          world.addMedia('post-1', 'image-1', {
            category: IngredientCategory.IMAGE,
          });
          world.addMedia('post-1', 'image-2', {
            category: IngredientCategory.IMAGE,
          });
        },
      ],
      [
        'the platform has no such audience',
        'channel_target_invalid',
        expect.stringContaining('does not support private visibility'),
        TWITTER,
        (world) => {
          world.row('post', 'post-1').visibility = PostVisibility.PRIVATE;
        },
      ],
      [
        'the text is too long for Threads',
        'channel_target_invalid',
        expect.stringContaining('Threads'),
        THREADS,
        (world) => {
          world.row('post', 'post-1').description = 'x'.repeat(501);
        },
      ],
      [
        'the video is longer than X allows',
        'media_duration_above_maximum',
        expect.stringContaining('1500s'),
        TWITTER,
        (world) =>
          world.addMedia('post-1', 'video-1', {
            mediaProbe: goodVideo({ durationSeconds: 1500 }),
          }),
      ],
    ])(
      'fails for good when %s',
      async (_name, code, message, platform, arrange) => {
        const world = createWorld(platform);
        world.addPost({ retryCount: 0 });
        arrange(world);

        const result = await world.deliver();

        expect(world.sent).toEqual([]);
        expect(result).toMatchObject({
          error: message,
          executionState: FAILED,
          success: false,
        });
        expectFailed(world, code, message);
        expect(world.history()).toEqual([PUBLISHING, FAILED]);
        // Nothing was sent, so a later run may reserve the post again.
        expect(world.receipt().status).toBe('released');
        expect(world.notices).toMatchObject([
          {
            entityId: 'post-1',
            key: ActivityKey.POST_FAILED,
            organizationId: ORG,
            userId: 'user-1',
          },
        ]);
      },
    );

    it('can be retried by its owner when the channel lost its token', async () => {
      const world = createWorld();
      world.addPost();
      Object.assign(world.channel, {
        accessToken: null,
        accessTokenSecret: null,
      });

      await world.deliver();

      expect(world.sent).toEqual([]);
      expectFailed(
        world,
        'credential_access_token_missing',
        'The provider account has no usable access credential.',
        true,
      );
    });

    it('tells the owner how much of the quota was used', async () => {
      const world = createWorld();
      world.addPost();
      world.settings.quotaTwitter = 1;
      world.addReply('earlier-post', {
        parentId: null,
        targetExecutionState: PUBLISHED,
      });

      await world.deliver();

      expect(world.notices).toMatchObject([
        { value: 'Quota exceeded: 1/1 posts for twitter' },
      ]);
    });

    it('points an organization that never paid at the plans', async () => {
      vi.stubEnv('GENFEED_CLOUD', 'true');
      const world = createWorld();
      world.addPost();

      const result = await world.deliver();

      expect(world.sent).toEqual([]);
      expect(result.error).toContain('/onboarding/plans?organization=acme');
      expectFailed(world, 'publishing_payment_required', result.error);
    });

    it('fails the waiting replies with it, and only those', async () => {
      const world = createWorld();
      world.addPost();
      const waiting = world.addReply('waiting');
      const cancelled = world.addReply('cancelled', {
        targetExecutionState: CANCELLED,
      });
      world.channel.isDeleted = true;

      await world.deliver();

      expect(waiting).toMatchObject({
        targetError: {
          code: 'parent_failed',
          isRetryable: false,
          message: 'Parent post failed',
        },
        targetExecutionState: FAILED,
      });
      expect(cancelled.targetExecutionState).toBe(CANCELLED);
    });

    it.each([
      ['deleted', { isDeleted: true }],
      ['published', { targetExecutionState: PUBLISHED }],
    ])(
      'tells nobody when the post was %s meanwhile',
      async (_name, columns) => {
        const world = createWorld();
        const post = world.addPost();
        const reply = world.addReply('reply-1');
        world.channel.isDeleted = true;
        world.before('credential store', () => Object.assign(post, columns));

        await expect(world.deliver()).rejects.toThrow();

        expect(post).toMatchObject(columns);
        expectUntold(world);
        expect(reply.targetExecutionState).toBe(SCHEDULED);
      },
    );

    it('stays failed when its notice cannot be stored', async () => {
      const world = createWorld();
      world.addPost();
      world.channel.isDeleted = true;
      world.onNotice = () => {
        throw new Error('activity store unavailable');
      };

      const result = await world.deliver();

      expect(result.executionState).toBe(FAILED);
      expectFailed(world, 'credential_not_found', 'Credential not found');
    });

    it('has its outcome stored before the attempt is given back when a check breaks', async () => {
      const world = createWorld();
      const post = world.addPost();
      const statesAtRelease: unknown[] = [];
      world.onQuery = (statement, args) => {
        if ((args.data as Row | undefined)?.status === 'released')
          statesAtRelease.push(post.targetExecutionState);
        if (statement === 'organizationSetting store')
          throw new Error('quota store unavailable');
      };

      await world.deliver();

      expect(world.sent).toEqual([]);
      expect(statesAtRelease).toHaveLength(1);
      expect(statesAtRelease).not.toContain(PUBLISHING);
      expect(world.receipt().status).toBe('released');
    });
  });

  describe('a check before the send that cannot run', () => {
    const NOT_SENT =
      'The checks before publishing could not be completed, so this post was not sent.';
    const breaks: Array<[string, (world: World) => void]> = [
      [
        'the quota settings cannot be read',
        (world) => world.breakQuery('organizationSetting store'),
      ],
      [
        'the post cannot be read once its attempt is reserved',
        (world) => {
          let isReserved = false;
          let isBroken = false;
          world.onQuery = (statement) => {
            if (statement === 'postProviderPublishReceipt.create')
              isReserved = true;
            if (isBroken || !isReserved || statement !== 'post.findFirst')
              return;
            isBroken = true;
            throw new Error('post.findFirst unavailable');
          };
        },
      ],
    ];

    it.each(breaks)(
      'is tried again and then sent once when %s',
      async (_name, breakCheck) => {
        const world = createWorld();
        const post = world.addPost();
        breakCheck(world);

        const result = await world.deliver();

        expect(result).toMatchObject({
          executionState: SCHEDULED,
          success: false,
        });
        expect(world.sent).toEqual([]);
        expect(post).toMatchObject({
          retryCount: 1,
          targetError: {
            code: 'provider_unavailable',
            isRetryable: true,
            message: NOT_SENT,
          },
          targetExecutionState: SCHEDULED,
        });
        expect(world.receipt().status).toBe('released');
        expectUntold(world);

        world.onQuery = () => {};
        await world.deliver('scheduled_sweep', 'execution-2');

        expect(world.sent).toHaveLength(1);
        expect(post).toMatchObject({
          targetError: null,
          targetExecutionState: PUBLISHED,
        });
      },
    );

    it('gives the team the original error the first time', async () => {
      const world = createWorld();
      world.addPost();
      const cause = new TypeError('settings.quota is undefined');
      world.onQuery = (statement) => {
        if (statement === 'organizationSetting store') throw cause;
      };

      await world.deliver();

      const logged = vi
        .mocked(world.logger.error)
        .mock.calls.filter(([, trace]) => trace === cause);
      expect(logged).toEqual([
        [expect.any(String), cause, { postId: 'post-1', retryCount: 0 }],
      ]);
    });

    it('fails after the third retry and tells its owner once, in plain words', async () => {
      const world = createWorld();
      const post = world.addPost();
      world.breakQuery('organizationSetting store');

      for (const run of [1, 2, 3]) {
        await world.deliver('scheduled_sweep', `execution-${run}`);
        expect(post).toMatchObject({
          retryCount: run,
          targetExecutionState: SCHEDULED,
        });
        expectUntold(world);
      }
      await world.deliver('scheduled_sweep', 'execution-4');

      expect(world.sent).toEqual([]);
      expectFailed(world, 'provider_unavailable', NOT_SENT);
      expect(world.notices).toMatchObject([{ key: ActivityKey.POST_FAILED }]);
      expect(JSON.stringify([world.notices, world.webhooks])).not.toContain(
        'organizationSetting',
      );
    });

    it.each([
      [
        'its kind',
        providerError(PublishErrorKind.CONTENT_REJECTED),
        'content_rejected',
      ],
      [
        'isRetryable: false',
        Object.assign(new Error('Provider said no'), {
          code: 'said_no',
          isRetryable: false,
        }),
        'said_no',
      ],
    ])(
      'stays final when the error says so by %s',
      async (_name, error, code) => {
        const world = createWorld();
        world.addPost();
        world.onQuery = (statement) => {
          if (statement === 'organizationSetting store') throw error;
        };

        await world.deliver();

        expect(world.sent).toEqual([]);
        expectFailed(world, code, 'Provider said no');
      },
    );

    it('does not bring back a post that was refused when a later step breaks', async () => {
      const world = createWorld();
      const post = world.addPost();
      world.channel.isDeleted = true;
      const failChildren = vi
        .spyOn(ScheduledPostFailureService.prototype, 'failChildren')
        .mockRejectedValueOnce(new Error('connection lost'));

      await expect(world.deliver()).rejects.toThrow(UNAVAILABLE);
      failChildren.mockRestore();

      expect(post).toMatchObject({
        retryCount: 0,
        targetError: { code: 'credential_not_found' },
        targetExecutionState: FAILED,
      });
      expect(world.history()).toEqual([PUBLISHING, FAILED]);
      expect(world.sent).toEqual([]);
    });

    it('meets the same check again when its refusal could not be stored', async () => {
      const world = createWorld();
      const post = world.addPost();
      world.channel.isDeleted = true;
      world.before(
        'activity.create',
        () => {
          throw new Error('connection lost');
        },
        ({ data }) => JSON.stringify(data).includes(FAILED),
      );

      await world.deliver();

      expect(post).toMatchObject({
        retryCount: 1,
        targetExecutionState: SCHEDULED,
      });
      expectUntold(world);

      await world.deliver('scheduled_sweep', 'execution-2');

      expect(world.sent).toEqual([]);
      expectFailed(world, 'credential_not_found', 'Credential not found');
      expect(world.notices).toHaveLength(1);
    });

    it('is left for the next sweep when the retry cannot be stored either', async () => {
      const world = createWorld();
      const post = world.addPost();
      let isDown = false;
      let refusedWrites = 0;
      world.onQuery = (statement) => {
        if (statement === 'organizationSetting store') isDown = true;
        else if (!isDown || statement !== 'activity.create' || refusedWrites++)
          return;
        throw new Error('connection lost');
      };

      await expect(world.deliver()).rejects.toThrow(UNAVAILABLE);

      expect(refusedWrites).toBe(1);
      expect(post).toMatchObject({
        targetError: null,
        targetExecutionState: PUBLISHING,
      });
      expect(world.receipt().status).toBe('released');
      expectUntold(world);

      world.onQuery = () => {};
      await world.deliver('scheduled_sweep', 'execution-2');

      expect(world.sent).toHaveLength(1);
      expect(post.targetExecutionState).toBe(PUBLISHED);
    });
  });

  describe('media', () => {
    const videoPost = (world: World, columns: Row = {}) =>
      world.addPost({ category: PostCategory.VIDEO, ...columns });

    it('goes out when it only breaks a recommendation', async () => {
      const world = createWorld();
      const post = world.addPost({ category: PostCategory.IMAGE });
      world.addMedia('post-1', 'image-1', {
        category: IngredientCategory.IMAGE,
        mediaProbe: goodVideo({
          audioCodec: null,
          container: 'jpeg',
          durationSeconds: null,
          frameRate: null,
          height: 500,
          kind: 'image',
          videoBitrate: null,
          videoCodec: null,
          width: 4000,
        }),
      });

      await world.deliver();

      expect(world.sent).toHaveLength(1);
      expect(post.targetExecutionState).toBe(PUBLISHED);
    });

    it.each([
      [0, 1],
      [1, 2],
    ])(
      'that cannot be measured holds an Instagram video at retry %i',
      async (retryCount, next) => {
        const world = createWorld(INSTAGRAM);
        const post = videoPost(world, { retryCount });
        world.addMedia('post-1', 'video-1');

        await world.deliver();

        expect(world.sent).toEqual([]);
        expect(post).toMatchObject({
          retryCount: next,
          targetError: { code: 'provider_unavailable', isRetryable: true },
          targetExecutionState: SCHEDULED,
        });
        expect(world.receipt().status).toBe('released');
        expectUntold(world);
      },
    );

    it('that still cannot be measured goes out on the last try', async () => {
      const world = createWorld(INSTAGRAM);
      videoPost(world, { retryCount: 2 });
      world.addMedia('post-1', 'video-1');

      await world.deliver();

      expect(world.sent).toHaveLength(1);
    });

    it('that is still being converted makes the post wait and uses up no try', async () => {
      const world = createWorld();
      const post = videoPost(world, { retryCount: 1 });
      world.addMedia('post-1', 'video-1', {
        generationSource: CHANNEL_VIDEO_GENERATION_SOURCE,
        mediaProbe: null,
        status: IngredientStatus.PROCESSING,
      });

      const result = await world.deliver();

      expect(result.executionState).toBe(SCHEDULED);
      expect(world.sent).toEqual([]);
      expect(post).toMatchObject({
        retryCount: 1,
        targetError: { code: 'media_converting', isRetryable: true },
        targetExecutionState: SCHEDULED,
      });
      expectUntold(world);
    });

    it.each([
      ['goes out with the post stops both', undefined, 0, FAILED],
      ['goes out later does not stop the post', 15, 1, PUBLISHED],
    ])(
      'a reply cannot use and that %s',
      async (_name, threadDelayMinutes, sent, state) => {
        const world = createWorld();
        const post = world.addPost();
        world.addReply('reply-1', { threadDelayMinutes });
        world.addMedia('reply-1', 'video-1', {
          mediaProbe: goodVideo({ durationSeconds: 1500 }),
        });

        await world.deliver();

        expect(world.sent).toHaveLength(sent);
        expect(post.targetExecutionState).toBe(state);
      },
    );
  });

  describe('what a post on X costs', () => {
    it.each([
      ['a post', 'Hello', 3, 'X post published'],
      [
        'a post with a link',
        `Hello ${LINK}`,
        30,
        'X post with a link published',
      ],
    ])(
      'charges %s once it is live',
      async (_name, description, amount, label) => {
        const world = createWorld();
        world.addPost({ description });

        await world.deliver();

        expect(world.charges).toEqual([
          {
            amount,
            brandId: 'brand-1',
            description: label,
            idempotencyKey: 'x-post-publish:post-1',
            organizationId: ORG,
            userId: 'user-1',
          },
        ]);
      },
    );

    it('refuses a link the wallet cannot pay, though it could pay plain text', async () => {
      const world = createWorld();
      world.addPost({ description: `Hello ${LINK}` });
      world.balance = 29;

      await world.deliver();

      expect(world.sent).toEqual([]);
      expect(world.charges).toEqual([]);
    });

    it('keeps the post published when the charge fails', async () => {
      const world = createWorld();
      const post = world.addPost();
      world.onCharge = () => {
        throw new Error('ledger unavailable');
      };

      const result = await world.deliver();

      expect(result.success).toBe(true);
      expect(post.targetExecutionState).toBe(PUBLISHED);
    });

    it('is nothing on another platform, even with an empty wallet', async () => {
      const world = createWorld(THREADS);
      world.addPost();
      world.balance = 0;

      await world.deliver();

      expect(world.sent).toHaveLength(1);
      expect(world.charges).toEqual([]);
    });

    it('is nothing for a post X refused', async () => {
      const world = createWorld();
      world.addPost();
      world.onPublish = async () => refused();

      await world.deliver();

      expect(world.charges).toEqual([]);
    });
  });

  describe('two runs for one post', () => {
    it('call the platform once', async () => {
      const world = createWorld();
      world.addPost();

      const outcomes = await Promise.allSettled([
        world.deliver(),
        world.deliver(),
      ]);

      expect(world.sent).toHaveLength(1);
      expect(outcomes.map(({ status }) => status).sort()).toEqual([
        'fulfilled',
        'rejected',
      ]);
      expect(world.row('post', 'post-1').targetExecutionState).toBe(PUBLISHED);
    });

    it.each([
      ['another run', 'other-run'],
      ['a duplicate of the same run', 'execution-1'],
    ])('leave the post to %s that is sending it', async (_name, owner) => {
      const world = createWorld();
      const post = world.addPost();
      await leaveInFlight(world, owner);
      // A check that would fail the post, had this run been allowed to.
      world.channel.isDeleted = true;

      await expect(world.deliver()).rejects.toThrow(IN_FLIGHT);

      expect(world.sent).toEqual([]);
      expect(post.targetExecutionState).toBe(PUBLISHING);
      expect(world.receipt().status).toBe('attempting');
      expectUntold(world);
    });

    it('do not both send when one stalled and lost its attempt', async () => {
      const world = createWorld();
      const post = world.addPost();
      world.before('organizationSetting store', () => {
        world.receipt().attemptToken = 'taken-over';
      });

      await expect(world.deliver()).rejects.toThrow(IN_FLIGHT);

      expect(world.sent).toEqual([]);
      expect(post.targetExecutionState).toBe(PUBLISHING);
      expect(world.receipt()).toMatchObject({
        attemptToken: 'taken-over',
        status: 'attempting',
      });
    });

    it('do not both resend a post that was never confirmed', async () => {
      const world = createWorld();
      world.addPost();
      await leaveUnconfirmed(world);

      const outcomes = await Promise.allSettled([
        world.deliver(),
        world.deliver(),
      ]);

      expect(world.sent).toHaveLength(1);
      expect(
        outcomes.filter(({ status }) => status === 'rejected'),
      ).toHaveLength(1);
    });

    it('cannot take over while a slow upload keeps its attempt alive', async () => {
      vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
      const world = createWorld();
      world.addPost();
      const isAlive: boolean[] = [];
      const startTimes: unknown[] = [];
      world.onPublish = async () => {
        startTimes.push(world.receipt().attemptStartedAt);
        for (let waited = 0; waited < 8; waited += 1) {
          await vi.advanceTimersByTimeAsync(PROVIDER_PUBLISH_LEASE_RENEWAL_MS);
          const renewedAt = world.receipt().leaseRenewedAt as Date;
          isAlive.push(
            Date.now() - renewedAt.getTime() <
              PROVIDER_PUBLISH_ATTEMPT_LEASE_MS,
          );
        }
        startTimes.push(world.receipt().attemptStartedAt);
        return live(TWITTER);
      };

      await world.deliver();

      expect(isAlive).toEqual(Array(8).fill(true));
      expect(startTimes[1]).toEqual(startTimes[0]);
      expect(vi.getTimerCount()).toBe(0);
    });

    it('can take over a send whose run died', async () => {
      const world = createWorld();
      const post = world.addPost();
      await leaveReceipt(world, {
        leaseRenewedAt: ago(PROVIDER_PUBLISH_ATTEMPT_LEASE_MS + MINUTE),
        status: 'attempting',
        workflowExecutionId: 'dead-run',
      });
      world.verifies(absent);

      await world.deliver();

      expect(world.checks).toHaveLength(1);
      expect(world.sent).toHaveLength(1);
      expect(post.targetExecutionState).toBe(PUBLISHED);
      expect(world.receipt().workflowExecutionId).toBe('execution-1');
    });
  });

  describe('when the database fails', () => {
    it.each([
      ['read', 'postProviderPublishReceipt.findFirst'],
      ['reserved', 'postProviderPublishReceipt.create'],
    ])(
      'sends and decides nothing when the attempt cannot be %s',
      async (_name, statement) => {
        const world = createWorld();
        const post = world.addPost();
        world.breakQuery(statement);

        await expect(world.deliver()).rejects.toThrow(UNAVAILABLE);

        expect(world.sent).toEqual([]);
        expect(post.targetExecutionState).toBe(PUBLISHING);
        expectUntold(world);
      },
    );

    it('never sends again a post the platform took but the table did not', async () => {
      const world = createWorld();
      const post = world.addPost();
      world.breakQuery('postPublishFinalization.create');

      await expect(world.deliver()).rejects.toThrow(
        'Provider publish succeeded but its state transition failed.',
      );

      expect(post).toMatchObject({
        externalId: null,
        retryCount: 0,
        targetExecutionState: PUBLISHING,
      });
      expect(world.receipt()).toMatchObject({
        externalId: 'live-1',
        status: 'accepted',
      });
      expectUntold(world);
      expect(world.charges).toEqual([]);

      world.onQuery = () => {};
      const result = await world.deliver('scheduled_sweep', 'execution-2');

      expect(result).toMatchObject({ externalId: 'live-1', success: true });
      expect(world.sent).toHaveLength(1);
      expect(post).toMatchObject({
        externalId: 'live-1',
        targetExecutionState: PUBLISHED,
      });
      expect(world.charges).toHaveLength(1);
      expect(world.webhooks).toMatchObject([{ event: 'published' }]);
    });

    it('settles the attempt with the post when it could not be noted right after the send', async () => {
      const world = createWorld();
      const post = world.addPost();
      world.breakQuery('postProviderPublishReceipt.updateMany', ({ data }) => {
        const { persistedAt, status } = data as Row;
        return status === 'accepted' && !persistedAt;
      });

      await world.deliver();

      expect(post.targetExecutionState).toBe(PUBLISHED);
      expect(world.receipt()).toMatchObject({
        externalId: 'live-1',
        status: 'accepted',
      });
    });
  });

  describe('a post the platform already took', () => {
    it.each<[string, (world: World) => void]>([
      ['its channel was removed', ({ channel }) => (channel.isDeleted = true)],
      [
        'its channel lost its token',
        ({ channel }) =>
          (channel.accessTokenSecret = channel.accessToken = null),
      ],
      [
        'the quota is used up',
        (world) => {
          world.settings.quotaTwitter = 1;
          world.addReply('earlier-post', {
            parentId: null,
            targetExecutionState: PUBLISHED,
          });
        },
      ],
      ['the wallet is empty', (world) => (world.balance = 0)],
      [
        'the channel cannot be read',
        (world) => world.breakQuery('credential store'),
      ],
      [
        'it is a breakout post that may no longer go out',
        (world) =>
          Object.assign(world.row('post', 'post-1'), {
            breakoutOutputId: 'output-1',
            targetExecutionState: PUBLISHING,
          }),
      ],
    ])(
      'is stored as published, not sent again, though %s',
      async (_name, arrange) => {
        const world = createWorld();
        const post = world.addPost();
        await leaveAccepted(world);
        arrange(world);

        const result = await world.deliver();

        expect(result).toMatchObject({ externalId: 'live-1', success: true });
        expect(world.sent).toEqual([]);
        expect(post).toMatchObject({
          externalId: 'live-1',
          targetExecutionState: PUBLISHED,
        });
        expect(world.charges).toHaveLength(1);
        expect(world.webhooks).toMatchObject([{ event: 'published' }]);
      },
    );

    describe('and a stopped run left behind', () => {
      const settle = async (world: World) =>
        world.service.persistRecordedAcceptedPublish(
          await world.loaded(),
          'scheduled_sweep',
          'execution-2',
        );

      it('is stored as published by the next run', async () => {
        const world = createWorld();
        const post = world.addPost();
        await leaveAccepted(world);
        post.targetExecutionState = PUBLISHING;

        const result = await settle(world);

        expect(result).toMatchObject({ externalId: 'live-1', success: true });
        expect(world.sent).toEqual([]);
        expect(post).toMatchObject({
          externalId: 'live-1',
          targetExecutionState: PUBLISHED,
          workflowExecutionId: 'execution-2',
        });
      });

      it('gets its replies: the first now, the delayed one later', async () => {
        const world = createWorld();
        const post = world.addPost();
        world.addReply('now');
        const later = world.addReply('later', { threadDelayMinutes: 15 });
        await leaveAccepted(world);
        post.targetExecutionState = PUBLISHING;

        await settle(world);

        expect(world.sent).toEqual([]);
        expect(world.replies).toEqual([
          { id: 'now', text: 'Text of now', to: 'live-1' },
        ]);
        expect((later.scheduledDate as Date).getTime()).toBe(
          (post.publishedAt as Date).getTime() + 15 * MINUTE,
        );
      });

      it('sends no reply when another run already stored it', async () => {
        const world = createWorld();
        const post = world.addPost();
        world.addReply('reply-1');
        await leaveAccepted(world);
        Object.assign(post, {
          externalId: 'live-1',
          targetExecutionState: PUBLISHED,
          workflowExecutionId: 'other-run',
        });

        await settle(world);

        expect(world.replies).toEqual([]);
        expect(post.workflowExecutionId).toBe('other-run');
        expect(world.charges).toEqual([]);
      });

      it('is stored without its replies when the channel is gone', async () => {
        const world = createWorld();
        const post = world.addPost();
        const reply = world.addReply('reply-1');
        await leaveAccepted(world);
        post.targetExecutionState = PUBLISHING;
        world.channel.isDeleted = true;

        await settle(world);

        expect(post.targetExecutionState).toBe(PUBLISHED);
        expect(world.replies).toEqual([]);
        expect(reply.targetExecutionState).toBe(SCHEDULED);
      });

      it('is left alone when nothing says the platform took it', async () => {
        const world = createWorld();
        const post = world.addPost();
        await leaveUnconfirmed(world);

        expect(await settle(world)).toBeNull();

        expect(post).toMatchObject({
          targetExecutionState: SCHEDULED,
          workflowExecutionId: null,
        });
      });
    });
  });

  describe('a send whose outcome is unknown', () => {
    const lostAnswers: Array<[string, () => Promise<PublishResult>]> = [
      [
        'throws',
        async () => {
          throw timeout();
        },
      ],
      [
        'returns',
        async () =>
          refused({
            error: 'ETIMEDOUT',
            errorKind: PublishErrorKind.OUTCOME_UNKNOWN,
          }),
      ],
    ];

    it.each(lostAnswers)(
      'is kept for checking and tried again when the publisher %s a timeout',
      async (_name, onPublish) => {
        const world = createWorld();
        const post = world.addPost();
        world.onPublish = onPublish;

        const result = await world.deliver();

        expect(result.executionState).toBe(SCHEDULED);
        expect(world.receipt().status).toBe('uncertain');
        expect(post).toMatchObject({
          retryCount: 1,
          targetError: { code: 'outcome_unknown', isRetryable: true },
          targetExecutionState: SCHEDULED,
        });
        expectUntold(world);
        expect(reports).toEqual([]);
      },
    );

    it.each(lostAnswers)(
      'never ends as failed on the last try when the publisher %s a timeout',
      async (_name, onPublish) => {
        const world = createWorld();
        const post = world.addPost({ retryCount: 3 });
        world.onPublish = onPublish;

        const result = await world.deliver();

        expect(result.executionState).toBe(PUBLISHING);
        expect(world.receipt().status).toBe('uncertain');
        expect(post).toMatchObject({
          retryCount: 3,
          targetError: { code: 'publish_outcome_unconfirmed' },
          targetExecutionState: PUBLISHING,
        });
        expectUntold(world);
      },
    );

    it('is stored as published when the platform has the post', async () => {
      const world = createWorld();
      const post = world.addPost();
      await leaveUnconfirmed(world);
      const { attemptStartedAt } = world.receipt();
      world.verifies(async () => live(TWITTER));

      await world.deliver();

      expect(world.sent).toEqual([]);
      expect(world.checks).toMatchObject([
        {
          context: { hasThreadChildren: false, postId: 'post-1' },
          since: attemptStartedAt,
        },
      ]);
      expect(post).toMatchObject({
        externalId: 'live-1',
        targetExecutionState: PUBLISHED,
      });
      expect(world.receipt()).toMatchObject({
        externalId: 'live-1',
        status: 'accepted',
      });
    });

    it('tells the check that the post has replies', async () => {
      const world = createWorld();
      world.addPost();
      world.addReply('reply-1');
      await leaveUnconfirmed(world);
      world.verifies(cannotTell);

      await world.deliver();

      expect(world.checks[0].context).toMatchObject({
        hasThreadChildren: true,
      });
    });

    it.each<[string, (world: World) => void]>([
      ['the platform does not have it', (world) => world.verifies(absent)],
      ['the platform cannot be asked', () => {}],
    ])('is sent again when %s', async (_name, arrange) => {
      const world = createWorld();
      const post = world.addPost();
      await leaveUnconfirmed(world);
      const { attemptStartedAt, attemptToken } = world.receipt();
      arrange(world);

      await world.deliver();

      expect(world.sent).toHaveLength(1);
      expect(post.targetExecutionState).toBe(PUBLISHED);
      expect(world.receipt()).toMatchObject({
        status: 'accepted',
        workflowExecutionId: 'execution-1',
      });
      expect(world.receipt().attemptToken).not.toBe(attemptToken);
      // The next check, if this answer is lost too, looks from this send on.
      expect(world.receipt().attemptStartedAt).not.toEqual(attemptStartedAt);
    });

    it.each([0, 3, 7])(
      'waits at retry %i, however often it runs, while the platform cannot answer',
      async (retryCount) => {
        const world = createWorld();
        const post = world.addPost({ retryCount });
        await leaveUnconfirmed(world);
        const { attemptStartedAt } = world.receipt();
        world.verifies(cannotTell);

        for (const run of ['execution-1', 'execution-2', 'execution-3']) {
          const startedAt = Date.now();
          const result = await world.deliver('scheduled_sweep', run);
          expect(result.executionState).toBe(PUBLISHING);
          // The sweep takes it again a minute after this date: in five minutes.
          const wait = (post.lastAttemptAt as Date).getTime() - startedAt;
          expect(Math.round(wait / MINUTE)).toBe(4);
        }

        expect(world.sent).toEqual([]);
        expect(post).toMatchObject({
          retryCount,
          targetError: {
            code: 'publish_outcome_unconfirmed',
            isRetryable: true,
          },
          targetExecutionState: PUBLISHING,
        });
        expect(world.receipt()).toMatchObject({
          attemptStartedAt,
          status: 'uncertain',
        });
        expectUntold(world);
      },
    );

    it('is not sent blind once its tries are used up', async () => {
      const world = createWorld();
      const post = world.addPost({ retryCount: 3 });
      await leaveUnconfirmed(world);

      await world.deliver();
      await world.deliver('scheduled_sweep', 'execution-2');

      expect(world.sent).toEqual([]);
      expect(post.targetExecutionState).toBe(PUBLISHING);
    });

    it('is reported to its owner once when a day passed without an answer', async () => {
      const world = createWorld();
      const post = world.addPost();
      await leaveUnconfirmed(world, { attemptStartedAt: ago(25 * HOUR) });
      world.verifies(cannotTell);

      const startedAt = Date.now();
      await world.deliver();
      await world.deliver('scheduled_sweep', 'execution-2');

      expect(post).toMatchObject({
        targetError: { code: 'publish_outcome_unverified', isRetryable: true },
        targetExecutionState: PUBLISHING,
      });
      const wait = (post.lastAttemptAt as Date).getTime() - startedAt;
      expect(Math.round(wait / MINUTE)).toBe(59);
      expect(world.notices).toMatchObject([
        {
          entityId: 'post-1',
          key: ActivityKey.POST_PUBLISH_UNVERIFIED,
          organizationId: ORG,
          userId: 'user-1',
        },
      ]);
      expect(world.webhooks).toEqual([]);
    });

    describe('and that the platform does not have', () => {
      it.each([
        [
          'with the last answer of the platform',
          { code: 'provider_unavailable', message: 'X is over capacity.' },
          'Provider publish retries exhausted. Last error: X is over capacity.',
          'provider_unavailable',
        ],
        [
          'without the note that it was waiting',
          {
            code: 'publish_outcome_unconfirmed',
            message: 'Not confirmed yet.',
          },
          'Provider publish retries exhausted',
          'unknown',
        ],
      ])(
        'ends as failed once its tries are used up, %s',
        async (_name, targetError, message, cause) => {
          const world = createWorld();
          world.addPost({ retryCount: 3, targetError });
          await leaveUnconfirmed(world);
          world.verifies(absent);

          await world.deliver();

          expect(world.sent).toEqual([]);
          expectFailed(world, 'publish_retries_exhausted', message);
          expect(world.receipt().status).toBe('released');
          expect(reports).toMatchObject([
            {
              hint: {
                tags: {
                  'publish.cause': cause,
                  'publish.error_code': 'publish_retries_exhausted',
                },
              },
              message: `Provider publish retries exhausted (${cause})`,
            },
          ]);
        },
      );

      it('is not failed when another run took it over meanwhile', async () => {
        const world = createWorld();
        const post = world.addPost({ retryCount: 3 });
        await leaveUnconfirmed(world);
        world.verifies(absent);
        takeOverAtFailure(world);

        const result = await world.deliver();

        expect(result.executionState).toBe(PUBLISHING);
        expect(post.targetExecutionState).toBe(PUBLISHING);
        expect(world.receipt()).toMatchObject({
          attemptToken: 'taken-over',
          status: 'attempting',
        });
        expectUntold(world);
      });

      it('fails when the quota is used up by then', async () => {
        const world = createWorld();
        world.addPost();
        await leaveUnconfirmed(world);
        world.verifies(absent);
        world.settings.quotaTwitter = 1;
        world.addReply('earlier-post', {
          parentId: null,
          targetExecutionState: PUBLISHED,
        });

        await world.deliver();

        expect(world.sent).toEqual([]);
        expectFailed(world, 'quota_exceeded', 'Quota exceeded');
        expect(world.receipt().status).toBe('released');
      });
    });

    it('keeps the time it was sent when the run stops before sending again', async () => {
      const world = createWorld();
      world.addPost();
      await leaveUnconfirmed(world);
      const { attemptStartedAt } = world.receipt();
      world.verifies(absent);
      world.breakQuery('organizationSetting store');

      await world.deliver();

      expect(world.sent).toEqual([]);
      expect(world.receipt()).toMatchObject({
        attemptStartedAt,
        status: 'released',
      });
    });

    it('is left as it is when its channel cannot be read', async () => {
      const world = createWorld();
      const post = world.addPost();
      await leaveUnconfirmed(world);
      world.breakQuery('credential store');

      await expect(world.deliver()).rejects.toThrow(UNAVAILABLE);

      expect(post.targetExecutionState).toBe(PUBLISHING);
      expect(world.receipt().status).toBe('uncertain');
      expectUntold(world);
    });

    it('is noted as found even when the post cannot be stored', async () => {
      const world = createWorld();
      world.addPost();
      await leaveUnconfirmed(world);
      world.verifies(async () => live(TWITTER));
      world.breakQuery('postPublishFinalization.create');

      await expect(world.deliver()).rejects.toThrow(
        'Provider publish succeeded but its state transition failed.',
      );

      expect(world.receipt()).toMatchObject({
        externalId: 'live-1',
        status: 'accepted',
      });
    });

    it('is checked before a used-up quota can fail the post', async () => {
      const world = createWorld();
      const post = world.addPost();
      await leaveUnconfirmed(world);
      world.verifies(async () => live(TWITTER));
      world.settings.quotaTwitter = 1;
      world.addReply('earlier-post', {
        parentId: null,
        targetExecutionState: PUBLISHED,
      });

      await world.deliver();

      expect(post.targetExecutionState).toBe(PUBLISHED);
    });

    it.each([
      [CredentialPlatform.TWITTER, TwitterPublisherService, 'ACTIVE'],
      [CredentialPlatform.LINKEDIN, LinkedInPublisherService, 'ACTIVE'],
      [CredentialPlatform.THREADS, ThreadsPublisherService, 'ACTIVE'],
      [CredentialPlatform.MASTODON, MastodonPublisherService, 'ACTIVE'],
      [CredentialPlatform.WORDPRESS, WordpressPublisherService, 'publish'],
      [CredentialPlatform.GHOST, GhostPublisherService, 'published'],
      [CredentialPlatform.SHOPIFY, ShopifyPublisherService, 'ACTIVE'],
      [CredentialPlatform.BEEHIIV, BeehiivPublisherService, 'confirmed'],
    ])(
      'is found by the real %s publisher, so it is not sent twice',
      async (platform, publisherClass, status) => {
        vi.spyOn(EncryptionUtil, 'decrypt').mockReturnValue('fixture-token');
        const world = createWorld(platform);
        const post = world.addPost({ label: 'Exact title' });
        world.channel.externalHandle = 'account-1';
        await leaveUnconfirmed(world);
        const startedAt = world.receipt().attemptStartedAt as Date;
        const createdAt = new Date(startedAt.getTime() + 1000);
        const listing = {
          listPublishVerificationPage: async () => ({
            items: [
              {
                createdAt,
                hasMedia: false,
                id: 'verified-parent',
                isReply: false,
                scheduledAt: post.scheduledDate,
                status,
                text: 'Scheduled post caption',
                title: 'Exact title',
                url: 'https://example.com/verified-parent',
                visibility:
                  platform === CredentialPlatform.LINKEDIN
                    ? 'PUBLIC'
                    : PostVisibility.PUBLIC,
              },
            ],
            nextCursor: null,
          }),
        };
        // The publisher's own check runs; only its network calls are fakes.
        world.publishers.set(
          platform,
          Object.assign(Object.create(publisherClass.prototype), {
            beehiivService: listing,
            credentialsService: world.credentials,
            ghostService: listing,
            httpService: {
              get: () =>
                of({
                  data: {
                    data: [
                      {
                        author_id: 'account-1',
                        created_at: createdAt.toISOString(),
                        id: 'verified-parent',
                        text: 'Scheduled post caption',
                      },
                    ],
                    meta: { result_count: 1 },
                  },
                }),
            },
            linkedInService: listing,
            mastodonService: listing,
            publish: world.publisher.publish,
            shopifyService: listing,
            threadsService: listing,
            twitterService: {
              buildTweetUrl: (id: string) =>
                `https://x.com/account/status/${id}`,
            },
            wordpressService: listing,
          }),
        );

        await world.deliver();

        expect(world.sent).toEqual([]);
        expect(post).toMatchObject({
          externalId: 'verified-parent',
          targetExecutionState: PUBLISHED,
        });
        expect(world.receipt().status).toBe('accepted');
      },
    );
  });

  describe('a post the platform refuses', () => {
    const throws = (error: Error) => async () => {
      throw error;
    };
    const failures: Array<
      [string, () => Promise<PublishResult>, string, string]
    > = [
      [
        'its balance at the platform is used up',
        throws(providerError(PublishErrorKind.PROVIDER_CREDITS_DEPLETED)),
        'provider_credits_depleted',
        'Provider said no',
      ],
      [
        'the content is rejected',
        throws(providerError(PublishErrorKind.CONTENT_REJECTED)),
        'content_rejected',
        'Provider said no',
      ],
      [
        'it is a duplicate',
        throws(
          providerError(PublishErrorKind.CONTENT_REJECTED, 'Duplicate.', {
            httpStatus: 403,
            providerCode: 'duplicate_content',
          }),
        ),
        'duplicate_content',
        'Duplicate.',
      ],
      [
        'the platform gives no reason',
        throws(providerError(PublishErrorKind.PROVIDER_REFUSED)),
        'provider_refused',
        'Provider said no',
      ],
      [
        'the publisher breaks',
        throws(new Error('Cannot read properties of undefined')),
        'provider_error',
        'Cannot read properties of undefined',
      ],
      [
        'Beehiiv rejects the key',
        throws(
          new BeehiivProviderError('authorization_failed', 'Bad key.', {
            isRetryable: false,
            statusCode: 401,
          }),
        ),
        'authorization_failed',
        'Bad key.',
      ],
      [
        'the publisher finds the caption too long',
        async () =>
          refused({ error: 'Too long.', errorCode: 'caption_too_long' }),
        'caption_too_long',
        'Too long.',
      ],
      [
        'the publisher stops it, whatever kind it adds',
        async () =>
          refused({
            errorCode: 'caption_too_long',
            errorKind: PublishErrorKind.OUTCOME_UNKNOWN,
          }),
        'caption_too_long',
        'Provider said no',
      ],
      [
        'the answer has no kind',
        async () => refused(),
        'provider_error',
        'Provider said no',
      ],
    ];

    it.each(failures)(
      'fails after one call when %s',
      async (_name, onPublish, code, message) => {
        const world = createWorld();
        const post = world.addPost();
        world.onPublish = onPublish;

        const result = await world.deliver();

        expect(result).toMatchObject({
          error: message,
          executionState: FAILED,
          success: false,
        });
        expect(world.sent).toHaveLength(1);
        expectFailed(world, code, message);
        expect(post.retryCount).toBe(0);
        expect(world.receipt().status).toBe('released');
        expect(world.notices).toMatchObject([
          { key: ActivityKey.POST_FAILED, userId: 'user-1' },
        ]);
      },
    );

    it('offers its owner a retry when the platform gave no reason', async () => {
      const world = createWorld();
      const post = world.addPost();
      world.onPublish = throws(
        providerError(PublishErrorKind.PROVIDER_REFUSED),
      );

      await world.deliver();

      expect(publishRecovery(post.targetError as never)).toBeNull();
    });

    it.each([
      [
        'a refusal of the platform',
        providerError(PublishErrorKind.PROVIDER_CREDITS_DEPLETED),
        1,
        0,
      ],
      [
        'a fault of the publisher',
        new Error('undefined is not iterable'),
        1,
        1,
      ],
      [
        'a duplicate, which its owner fixes',
        providerError(PublishErrorKind.CONTENT_REJECTED, 'Duplicate.', {
          providerCode: 'duplicate_content',
        }),
        0,
        0,
      ],
    ])(
      'reports %s to the team as it should',
      async (_name, error, reported, logged) => {
        const world = createWorld();
        world.addPost();
        world.onPublish = throws(error);

        await world.deliver();

        expect(reports).toHaveLength(reported);
        expect(vi.mocked(world.logger.error).mock.calls).toHaveLength(logged);
      },
    );

    it('names the code, the platform and the post in the report', async () => {
      const world = createWorld();
      world.addPost();
      world.onPublish = throws(
        providerError(PublishErrorKind.PROVIDER_CREDITS_DEPLETED),
      );

      await world.deliver();

      expect(reports).toMatchObject([
        {
          hint: {
            extra: { organizationId: ORG, postId: 'post-1' },
            tags: {
              'publish.error_code': 'provider_credits_depleted',
              'publish.platform': TWITTER,
            },
          },
          message: 'Provider said no',
        },
      ]);
    });

    it('asks its owner to post a refused X quote by hand', async () => {
      const world = createWorld();
      const post = world.addPost({
        description: 'Shipped X quote scheduling.',
        quoteTweetId: '1856322244019101979',
      });
      world.onPublish = async () =>
        refused({
          error: 'X refused this quote.',
          errorCode: 'x_quote_refused',
        });

      await world.deliver();

      expect(post).toMatchObject({
        targetError: { code: 'x_quote_refused', isRetryable: false },
        targetExecutionState: FAILED,
      });
      expect(world.notices).toMatchObject([
        {
          key: ActivityKey.POST_MANUAL_POST_NEEDED,
          value: expect.stringContaining(
            'https://x.com/intent/post?text=Shipped+X+quote+scheduling.&url=https%3A%2F%2Fx.com%2Fi%2Fstatus%2F1856322244019101979',
          ),
        },
      ]);
      expect(reports).toEqual([]);
    });

    describe('for now', () => {
      const unavailable: Array<[string, () => Promise<PublishResult>]> = [
        ['thrown', throws(providerError(PublishErrorKind.RETRY_LATER))],
        [
          'returned',
          async () => refused({ errorKind: PublishErrorKind.RETRY_LATER }),
        ],
      ];

      it.each(unavailable)(
        'is tried again and nobody is told (%s)',
        async (_name, onPublish) => {
          const world = createWorld();
          const post = world.addPost({ retryCount: 2 });
          world.onPublish = onPublish;

          const result = await world.deliver();

          expect(result).toMatchObject({
            executionState: SCHEDULED,
            success: false,
          });
          expect(post).toMatchObject({
            retryCount: 3,
            targetError: {
              code: 'provider_unavailable',
              isRetryable: true,
              message: 'Provider said no',
            },
            targetExecutionState: SCHEDULED,
          });
          expect(world.receipt().status).toBe('released');
          expect(world.history()).toEqual([PUBLISHING, SCHEDULED]);
          expectUntold(world);
          expect(reports).toEqual([]);
        },
      );

      it.each(unavailable)(
        'fails after the third retry (%s)',
        async (_name, onPublish) => {
          const world = createWorld();
          world.addPost({ retryCount: 3 });
          world.onPublish = onPublish;

          await world.deliver();

          expectFailed(world, 'provider_unavailable', 'Provider said no');
        },
      );

      it('goes out on the next run', async () => {
        const world = createWorld();
        const post = world.addPost();
        const { onPublish } = world;
        world.onPublish = unavailable[0][1];
        await world.deliver();
        world.onPublish = onPublish;

        await world.deliver('scheduled_sweep', 'execution-2');

        expect(world.sent).toHaveLength(2);
        expect(post).toMatchObject({
          targetError: null,
          targetExecutionState: PUBLISHED,
        });
        expect(world.receipt().workflowExecutionId).toBe('execution-2');
      });

      it.each([
        ['throws', throws(providerError(PublishErrorKind.CONTENT_REJECTED))],
        ['returns', async () => refused()],
      ])(
        'is left alone when another run took the post before the publisher %s',
        async (_name, onPublish) => {
          const world = createWorld();
          const post = world.addPost();
          world.onPublish = async () => {
            post.workflowExecutionId = 'other-run';
            return onPublish();
          };

          await world.deliver();

          expect(post).toMatchObject({
            targetExecutionState: PUBLISHING,
            workflowExecutionId: 'other-run',
          });
          expectUntold(world);
        },
      );
    });
  });

  describe('a rate limit', () => {
    const limited = (retryAfterMs?: number) => async () =>
      refused({
        error: '429 rate limit',
        errorKind: PublishErrorKind.RATE_LIMITED,
        retryAfterMs,
      });
    const firstLimited = (since: number) => ({
      code: 'rate_limited',
      failedAt: ago(since).toISOString(),
      isRetryable: true,
      message: '429 rate limit',
    });

    it.each([
      ['the reset the platform named', 45 * MINUTE, 45],
      ['fifteen minutes when it named none', undefined, 15],
      ['six hours at most', 48 * HOUR, 360],
    ])(
      'waits for %s and uses up no try',
      async (_name, retryAfterMs, minutes) => {
        const world = createWorld();
        const post = world.addPost({ retryCount: 3 });
        world.onPublish = limited(retryAfterMs);

        const startedAt = Date.now();
        await world.deliver();

        expect(post).toMatchObject({
          retryCount: 3,
          targetError: {
            code: 'rate_limited',
            isRetryable: true,
            message: expect.stringMatching(
              /^429 rate limit Next attempt at \d/,
            ),
          },
          targetExecutionState: SCHEDULED,
        });
        // The sweep takes a post again a minute after its last attempt.
        const wait =
          (post.lastAttemptAt as Date).getTime() + MINUTE - startedAt;
        expect(Math.round(wait / MINUTE)).toBe(minutes);
        expectUntold(world);
      },
    );

    it('counts the day it may last from the first one', async () => {
      const world = createWorld();
      const targetError = firstLimited(23 * HOUR);
      const post = world.addPost({ targetError });
      world.onPublish = limited();

      await world.deliver();

      expect(post).toMatchObject({
        targetError: { failedAt: targetError.failedAt },
        targetExecutionState: SCHEDULED,
      });
    });

    it('fails the post after a day, in a form the workflow accepts', async () => {
      const world = createWorld();
      world.addPost({ targetError: firstLimited(25 * HOUR) });
      world.onPublish = limited(MINUTE);

      const outcome = await world.deliver();

      expectFailed(
        world,
        'rate_limited',
        'Still rate limited by the provider after 24 hours. 429 rate limit',
      );
      const contract = compileActionContract(
        SCHEDULED_POST_ACTION_IDS.DELIVER,
        getActionDefinition(SCHEDULED_POST_ACTION_IDS.DELIVER) as never,
      );
      expect(() =>
        contract.validateOutput(outcome, {
          nodeId: 'node',
          runId: 'run',
          workflowId: 'workflow',
          workflowVersionId: 'version',
        }),
      ).not.toThrow();
    });
  });

  describe('a channel the platform no longer accepts', () => {
    const refuses = (world: World, kind: PublishErrorKind) => {
      world.onPublish = async () => {
        throw providerError(kind, 'Token refused');
      };
    };
    const expectDisconnected = (world: World) => {
      expect(world.channel.isConnected).toBe(false);
      expectFailed(world, 'channel_disconnected', 'Token refused');
      expect(world.notices.map(({ key }) => key)).toEqual([
        ActivityKey.SOCIAL_INTEGRATION_DISCONNECTED,
        ActivityKey.POST_FAILED,
      ]);
    };

    it('gets a new token once and the post runs again at once, using up no try', async () => {
      const world = createWorld();
      const post = world.addPost({ retryCount: 3 });
      refuses(world, PublishErrorKind.TOKEN_MUST_REFRESH);

      const startedAt = Date.now();
      await world.deliver();

      expect(world.refreshes).toEqual(['cred-1']);
      expect(world.channel.isConnected).toBe(true);
      expect(post).toMatchObject({
        retryCount: 3,
        targetError: { code: 'token_refreshed', isRetryable: true },
        targetExecutionState: SCHEDULED,
      });
      const lastAttemptAt = (post.lastAttemptAt as Date).getTime();
      expect(Math.round((startedAt - lastAttemptAt) / MINUTE)).toBe(1);
      expectUntold(world);
    });

    it('is disconnected when the new token is refused too', async () => {
      const world = createWorld();
      world.addPost();
      refuses(world, PublishErrorKind.TOKEN_MUST_REFRESH);

      await world.deliver();
      await world.deliver('scheduled_sweep', 'execution-2');

      expect(world.refreshes).toEqual(['cred-1']);
      expectDisconnected(world);
    });

    it('is disconnected when no new token can be had', async () => {
      const world = createWorld();
      world.addPost();
      world.canRefresh = false;
      refuses(world, PublishErrorKind.TOKEN_MUST_REFRESH);

      await world.deliver();

      expectDisconnected(world);
    });

    it('is disconnected without asking for a token when access was revoked', async () => {
      const world = createWorld();
      world.addPost();
      refuses(world, PublishErrorKind.CHANNEL_DISCONNECTED);

      await world.deliver();

      expect(world.refreshes).toEqual([]);
      expectDisconnected(world);
    });
  });

  describe('the replies of a post', () => {
    it('go out under it, and the delayed ones get their time', async () => {
      const world = createWorld();
      const post = world.addPost();
      world.addReply('first', { description: 'First', order: 1 });
      const second = world.addReply('second', {
        description: 'Second',
        order: 2,
        threadDelayMinutes: 15,
      });

      await world.deliver();

      expect(world.replies).toEqual([
        { id: 'first', text: 'First', to: 'live-1' },
      ]);
      expect(second.targetExecutionState).toBe(SCHEDULED);
      expect(reports).toEqual([]);
      expect((second.scheduledDate as Date).getTime()).toBe(
        (post.publishedAt as Date).getTime() + 15 * MINUTE,
      );
      expect(
        world.charges.map(({ amount, idempotencyKey }) => [
          idempotencyKey,
          amount,
        ]),
      ).toEqual(
        [
          ['x-post-publish:post-1', 3],
          ['x-post-publish:first', 3],
        ].reverse(),
      );
    });

    it.each([
      ['a reply that goes out with it', null],
      ['a delayed comment', 15],
    ])(
      'are not sent, nor is the post, when the wallet cannot pay for %s',
      async (_name, threadDelayMinutes) => {
        const world = createWorld();
        const post = world.addPost();
        const reply = world.addReply('reply-1', { threadDelayMinutes });
        world.balance = 5;

        await world.deliver();

        expect(world.replies).toEqual([]);
        expect(world.charges).toEqual([]);
        expect(post).toMatchObject({
          externalId: null,
          targetError: {
            code: 'x_posting_insufficient_credits',
            message: expect.stringContaining(
              'This needs 6 credits and you have 5.',
            ),
          },
          targetExecutionState: FAILED,
        });
        expect(reply).toMatchObject({
          targetError: { code: 'parent_failed' },
          targetExecutionState: FAILED,
        });
      },
    );

    it('are sent and charged in full from a wallet with exactly enough', async () => {
      const world = createWorld();
      world.addPost();
      for (const order of [1, 2, 3, 4, 5]) {
        world.addReply(`reply-${order}`, { order });
      }
      world.balance = 18;

      await world.deliver();

      expect(world.replies).toHaveLength(5);
      expect(world.charges).toHaveLength(6);
      expect(world.balance).toBe(0);
    });

    it('stay behind when the wallet was spent while the post went out', async () => {
      const world = createWorld();
      const post = world.addPost();
      const reply = world.addReply('reply-1', { order: 1 });
      const delayed = world.addReply('reply-2', {
        order: 2,
        threadDelayMinutes: 15,
      });
      const publish = world.onPublish;
      world.onPublish = async (...args: Parameters<typeof publish>) => {
        world.balance = 3;
        return publish(...args);
      };

      await world.deliver();

      expect(post.targetExecutionState).toBe(PUBLISHED);
      expect(world.replies).toEqual([]);
      expect(reply).toMatchObject({
        targetError: { code: 'x_posting_insufficient_credits' },
        targetExecutionState: FAILED,
      });
      expect(delayed.targetExecutionState).toBe(SCHEDULED);
    });

    it('never overtake the one before them', async () => {
      const world = createWorld();
      const post = world.addPost();
      world.addReply('first', { order: 1, threadDelayMinutes: 15 });
      const second = world.addReply('second', {
        order: 2,
        threadDelayMinutes: 5,
      });

      await world.deliver();

      expect((second.scheduledDate as Date).getTime()).toBe(
        (post.publishedAt as Date).getTime() + 15 * MINUTE,
      );
    });

    it('cost nothing when X did not take them', async () => {
      const world = createWorld();
      world.addPost();
      world.addReply('taken');
      world.addReply('dropped');
      world.publisher.publishThreadChildren = async () => {
        world.row('post', 'taken').targetExecutionState = PUBLISHED;
      };

      await world.deliver();

      expect(world.charges.map((charge) => charge.idempotencyKey)).toEqual([
        'x-post-publish:taken',
        'x-post-publish:post-1',
      ]);
    });

    it('fail with it when the platform refuses the post', async () => {
      const world = createWorld();
      world.addPost();
      const reply = world.addReply('reply-1');
      world.onPublish = async () => refused();

      await world.deliver();

      expect(reply).toMatchObject({
        targetError: { code: 'parent_failed' },
        targetExecutionState: FAILED,
      });
    });

    it('fail without the post when the platform refuses them', async () => {
      const world = createWorld();
      const post = world.addPost();
      const reply = world.addReply('reply-1');
      world.onReplies = async () => {
        throw providerError(PublishErrorKind.CONTENT_REJECTED, 'No replies');
      };

      const result = await world.deliver();

      expect(result.success).toBe(true);
      expect(post.targetExecutionState).toBe(PUBLISHED);
      expect(reply).toMatchObject({
        targetError: { code: 'content_rejected', message: 'No replies' },
        targetExecutionState: FAILED,
      });
      expect(world.charges).toHaveLength(1);
      expect(world.webhooks).toMatchObject([{ event: 'published' }]);
    });

    it.each([
      ['has no threads', { supportsThreads: false }],
      ['cannot send replies', { publishThreadChildren: undefined }],
    ])(
      'stay where they are on a platform that %s',
      async (_name, publisher) => {
        const world = createWorld();
        world.addPost();
        const reply = world.addReply('reply-1');
        Object.assign(world.publisher, publisher);

        await world.deliver();

        expect(world.replies).toEqual([]);
        expect(reply.targetExecutionState).toBe(SCHEDULED);
      },
    );

    it('that cannot go out are reported to the team', async () => {
      const world = createWorld();
      world.addPost();
      world.addReply('failed', { targetExecutionState: FAILED });
      world.addReply('cancelled', { targetExecutionState: CANCELLED });
      world.addReply('published', { targetExecutionState: PUBLISHED });

      await world.deliver();

      expect(reports).toMatchObject([
        {
          hint: { extra: { childPostIds: ['failed'], parentPostId: 'post-1' } },
          message: 'Thread replies skipped after the parent published',
        },
      ]);
    });
  });

  describe('a breakout response', () => {
    const breakout = (world: World, columns: Row = {}) => {
      world.insert('agentStrategy', {
        brandId: 'brand-1',
        config: {},
        id: 'strategy-1',
        organizationId: ORG,
      });
      world.insert('breakoutResponse', {
        brandId: 'brand-1',
        credentialId: 'cred-1',
        id: 'response-1',
        organizationId: ORG,
        platform: TWITTER,
      });
      world.insert('breakoutResponseOutput', {
        brandId: 'brand-1',
        credentialId: 'cred-1',
        id: 'output-1',
        organizationId: ORG,
        publicationActor: null,
        responseId: 'response-1',
        workflowExecutionId: 'generating-run',
      });
      return world.addPost({
        agentStrategyId: 'strategy-1',
        breakoutOutputId: 'output-1',
        targetExecutionState: PUBLISHING,
        ...columns,
      });
    };
    const turnOn = ({ settings }: World) =>
      Object.assign(settings, {
        isBreakoutAutoPublishEnabled: true,
        isBreakoutResponsesEnabled: true,
      });

    it.each([
      [
        'its organization turned them off',
        () => {},
        'Breakout publication held: org_breakout_disabled',
      ],
      ['nobody stands behind it any more', turnOn, 'Breakout execution denied'],
    ])(
      'is stopped right before the send when %s',
      async (_name, arrange, message) => {
        const world = createWorld();
        breakout(world);
        arrange(world);

        const result = await world.deliver();

        expect(result).toMatchObject({
          error: message,
          executionState: FAILED,
        });
        expect(world.sent).toEqual([]);
        expectFailed(world, 'breakout_publication_held', message);
        expect(world.receipt().status).toBe('released');
      },
    );

    it('is stopped before it starts, and reserves nothing', async () => {
      const world = createWorld();
      breakout(world, { targetExecutionState: SCHEDULED });

      const result = await world.deliver();

      expect(result.executionState).toBe(FAILED);
      expect(world.sent).toEqual([]);
      expect(world.row('post', 'post-1').targetError).toMatchObject({
        code: 'breakout_publication_held',
      });
      expect(world.table('postProviderPublishReceipt')).toEqual([]);
    });

    it('is not held when it cannot be checked before the send', async () => {
      const world = createWorld();
      const post = breakout(world);
      world.breakQuery('breakoutResponseOutput.findFirst');

      await world.deliver();

      expect(world.sent).toEqual([]);
      expect(post.targetError).not.toMatchObject({
        code: 'breakout_publication_held',
      });
      expect(world.receipt().status).toBe('released');
    });

    it('stays scheduled when it cannot be checked at the start', async () => {
      const world = createWorld();
      const post = breakout(world, { targetExecutionState: SCHEDULED });
      world.breakQuery('breakoutResponseOutput.findFirst');

      await expect(world.deliver()).rejects.toThrow('unavailable');

      expect(world.sent).toEqual([]);
      expect(post).toMatchObject({
        targetError: null,
        targetExecutionState: SCHEDULED,
      });
    });
  });

  describe('a long overdue post whose release never existed', () => {
    const OLD = ago(90 * 24 * HOUR);
    const overdue = { groupId: 'never-a-release', scheduledDate: OLD };

    it('is not sent; its owner reads why, in the app only', async () => {
      const world = createWorld();
      const post = world.addPost(overdue);

      await world.deliver();

      expect(world.sent).toEqual([]);
      expectFailed(
        world,
        SCHEDULED_POST_MISSED_CODE,
        SCHEDULED_POST_MISSED_MESSAGE,
      );
      expect(post.lastAttemptAt).toBeNull();
      expect(world.notices).toMatchObject([
        {
          alert: { channels: ['in_app'] },
          value: expect.stringContaining(SCHEDULED_POST_MISSED_MESSAGE),
        },
      ]);
    });

    it.each([
      ['an old send that was checked just now', OLD, () => new Date()],
      ['a fresh attempt of a run that never sent it', new Date(), () => OLD],
    ])(
      'is not sent again after %s',
      async (_name, attemptStartedAt, triedAt) => {
        const world = createWorld();
        world.addPost(overdue);
        await leaveUnconfirmedOverdue(world, attemptStartedAt);
        world.row('post', 'post-1').lastAttemptAt = triedAt();
        world.verifies(absent);

        await world.deliver();

        expect(world.sent).toEqual([]);
        expectFailed(
          world,
          SCHEDULED_POST_MISSED_CODE,
          SCHEDULED_POST_MISSED_MESSAGE,
        );
      },
    );

    it.each<[string, Row, (world: World) => void]>([
      ['it is only a minute late', { scheduledDate: ago(MINUTE) }, () => {}],
      [
        'its release exists after all',
        {},
        (world) =>
          world.insert('postGroup', {
            id: 'never-a-release',
            organizationId: ORG,
            statusTransitions: [],
          }),
      ],
    ])('is sent when %s', async (_name, columns, arrange) => {
      const world = createWorld();
      const post = world.addPost({ ...overdue, ...columns });
      arrange(world);

      await world.deliver();

      expect(world.sent).toHaveLength(1);
      expect(post.targetExecutionState).toBe(PUBLISHED);
    });

    it('stays unconfirmed when the platform cannot be asked', async () => {
      const world = createWorld();
      const post = world.addPost(overdue);
      await leaveUnconfirmedOverdue(world, OLD);

      await world.deliver();

      expect(world.sent).toEqual([]);
      expect(post.targetExecutionState).toBe(PUBLISHING);
    });

    it('says it missed its time when something else stopped it first', async () => {
      const world = createWorld();
      world.addPost(overdue);

      await world.service.failTerminalValidation(
        await world.loaded(),
        new Error('Approval is already executing.'),
      );

      expect(world.notices).toMatchObject([
        { alert: { channels: ['in_app'] } },
      ]);

      expectFailed(
        world,
        SCHEDULED_POST_MISSED_CODE,
        SCHEDULED_POST_MISSED_MESSAGE,
      );
    });
  });

  describe('a due post whose Policy check could not run', () => {
    const HELD = new Error(BRAND_POLICY_CHECK_UNAVAILABLE_MESSAGE);
    const retry = async (world: World) =>
      world.retryPolicyCheck(await world.loaded(), HELD);

    it('stays scheduled, says so and is due again later, unsent', async () => {
      const world = createWorld();
      const post = world.addPost();

      const result = await retry(world);

      expect(result).toMatchObject({
        executionState: SCHEDULED,
        success: false,
      });
      expect(post).toMatchObject({
        retryCount: 0,
        targetError: {
          code: 'policy_check_unavailable',
          isRetryable: true,
          message: expect.stringContaining('The check runs again at'),
        },
        targetExecutionState: SCHEDULED,
      });
      // The sweep reads it again a minute after its last attempt.
      const nextCheckAt = (post.lastAttemptAt as Date).getTime() + MINUTE;
      expect(nextCheckAt).toBeGreaterThan(Date.now() + 14 * MINUTE);
      expect(nextCheckAt).toBeLessThanOrEqual(Date.now() + 15 * MINUTE);
      expect(post.targetError).toMatchObject({
        message: expect.stringContaining(new Date(nextCheckAt).toISOString()),
      });
      expect(world.sent).toEqual([]);
      expect(world.notices).toEqual([]);
      expectUntold(world);
    });

    it.each([
      ['keeps waiting inside the window', 23 * HOUR, 48 * HOUR, SCHEDULED],
      ['fails once the window has passed', 25 * HOUR, 48 * HOUR, FAILED],
      ['starts a new window for a new date', 25 * HOUR, MINUTE, SCHEDULED],
    ])('%s', async (_name, failedAgo, dueAgo, state) => {
      const world = createWorld();
      const failedAt = ago(failedAgo).toISOString();
      const post = world.addPost({
        lastAttemptAt: ago(MINUTE),
        scheduledDate: ago(dueAgo),
        targetError: {
          code: 'policy_check_unavailable',
          failedAt,
          isRetryable: true,
          message: 'waiting',
        },
      });

      await retry(world);

      expect(post.targetExecutionState).toBe(state);
      expect(world.sent).toEqual([]);
      if (state === FAILED) {
        expectFailed(
          world,
          'publish_validation_failed',
          expect.stringContaining('could not run for 24 hours'),
        );
        expect(world.notices).toMatchObject([{ key: ActivityKey.POST_FAILED }]);
      } else if (dueAgo > failedAgo) {
        expect(post.targetError).toMatchObject({ failedAt });
      }
    });

    it.each([
      ['a person gave it a new date', { scheduledDate: ago(0) }],
      [
        'another run started publishing it',
        { targetExecutionState: PUBLISHING },
      ],
    ])(
      'leaves the post alone when %s since it was read',
      async (_name, change) => {
        const world = createWorld();
        const post = world.addPost({ updatedAt: ago(MINUTE) });
        const loaded = await world.loaded();
        Object.assign(post, change, { updatedAt: new Date() });

        const result = await world.retryPolicyCheck(loaded, HELD);

        expect(result).toEqual({ reason: 'not_eligible', skipped: true });
        expect(post).toMatchObject({
          ...change,
          lastAttemptAt: null,
          targetError: null,
        });
        expectUntold(world);
      },
    );

    it.each([
      ['has no date the sweep would read', { scheduledDate: null }],
      [
        'may already be with its provider',
        { targetExecutionState: PUBLISHING },
      ],
    ])('fails at once when it %s', async (_name, columns) => {
      const world = createWorld();
      world.addPost(columns);

      await retry(world);

      expectFailed(world, 'publish_validation_failed', HELD.message);
    });

    it('is not kept alive when it missed its time long ago', async () => {
      const world = createWorld();
      world.addPost({
        groupId: 'never-a-release',
        scheduledDate: ago(90 * 24 * HOUR),
      });

      await retry(world);

      expectFailed(
        world,
        SCHEDULED_POST_MISSED_CODE,
        SCHEDULED_POST_MISSED_MESSAGE,
      );
    });
  });

  describe('a post its workflow cannot send', () => {
    const REASON = 'Canonical Post digest no longer matches pin.';
    const fail = async (world: World, error: unknown = new Error(REASON)) =>
      world.service.failTerminalValidation(await world.loaded(), error);

    it('fails with the reason and tells its owner, not the team', async () => {
      const world = createWorld();
      const post = world.addPost();

      const result = await fail(world);

      expect(result).toMatchObject({ error: REASON, executionState: FAILED });
      expectFailed(world, 'publish_validation_failed', REASON);
      expect(post.retryCount).toBe(0);
      expect(world.receipt().status).toBe('released');
      expect(world.notices).toMatchObject([{ key: ActivityKey.POST_FAILED }]);
      expect(reports).toEqual([]);
    });

    it('cannot be sent by another run while it is being failed', async () => {
      const world = createWorld();
      const post = world.addPost();
      const statuses: unknown[] = [];
      world.onQuery = (statement) => {
        if (statement === 'activity.create')
          statuses.push(world.receipt().status);
      };

      await fail(world);

      expect(statuses).toEqual(['attempting']);
      expect(post.targetExecutionState).toBe(FAILED);
    });

    it.each([
      [new Error(''), ''],
      ['validation failed', 'Publish validation failed'],
    ])('gives %j as the reason %j', async (error, message) => {
      const world = createWorld();
      world.addPost();

      expect((await fail(world, error)).error).toBe(message);
    });

    it.each<[string, (world: World) => Promise<void>, Row]>([
      [
        'another run is sending it',
        (world) => leaveInFlight(world),
        { executionState: PUBLISHING, success: false },
      ],
      [
        'nobody knows whether it went out',
        (world) => leaveUnconfirmed(world),
        { executionState: PUBLISHING, success: false },
      ],
      [
        'the platform already took it',
        leaveAccepted,
        { executionState: PUBLISHING, externalId: 'live-1', success: true },
      ],
    ])('is not failed when %s', async (_name, arrange, expected) => {
      const world = createWorld();
      const post = world.addPost();
      await arrange(world);
      post.targetExecutionState = PUBLISHING;
      const receipt = structuredClone(world.receipt());

      expect(await fail(world)).toMatchObject(expected);

      expect(post.targetExecutionState).toBe(PUBLISHING);
      expect(world.receipt()).toEqual(receipt);
      expectUntold(world);
    });

    it.each<[string, (world: World) => void]>([
      [
        'before it is failed',
        (world) =>
          world.before('postProviderPublishReceipt.updateMany', () =>
            takeOver(world),
          ),
      ],
      ['while it is failed', (world) => takeOverAtFailure(world)],
    ])(
      'is not failed when another run takes it over %s',
      async (_name, arrange) => {
        const world = createWorld();
        const post = world.addPost();
        arrange(world);

        const result = await fail(world);

        expect(result.executionState).toBe(PUBLISHING);
        expect(post.targetExecutionState).toBe(SCHEDULED);
        expect(world.receipt()).toMatchObject({
          attemptToken: 'taken-over',
          status: 'attempting',
        });
        expectUntold(world);
      },
    );

    it('is not failed when it was published meanwhile', async () => {
      const world = createWorld();
      const post = world.addPost();
      const loaded = await world.loaded();
      post.targetExecutionState = PUBLISHED;

      const result = await world.service.failTerminalValidation(
        loaded,
        new Error(REASON),
      );

      expect(result.executionState).toBe(PUBLISHING);
      expect(post.targetExecutionState).toBe(PUBLISHED);
      expectUntold(world);
    });
  });
});
