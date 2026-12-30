import { CredentialPublishingReadinessService } from '@api/collections/credentials/services/credential-publishing-readiness.service';
import { TikTokBookingAudienceService } from '@api/collections/credentials/services/tiktok-booking-audience.service';
import { PostGroupContractService } from '@api/collections/post-groups/services/post-group-contract.service';
import { PostGroupIdempotencyService } from '@api/collections/post-groups/services/post-group-idempotency.service';
import { PostGroupPersistenceService } from '@api/collections/post-groups/services/post-group-persistence.service';
import { PostGroupReadinessService } from '@api/collections/post-groups/services/post-group-readiness.service';
import { PostGroupsService } from '@api/collections/post-groups/services/post-groups.service';
import { PostEntity } from '@api/collections/posts/entities/post.entity';
import { PostsService } from '@api/collections/posts/services/posts.service';
import {
  SCHEDULED_POST_ACTION_IDS,
  type ScheduledPostWorkflowInput,
} from '@api/collections/posts/services/scheduled-post-workflow-definition';
import { ScheduledPostWorkflowQueueService } from '@api/collections/posts/services/scheduled-post-workflow-queue.service';
import { PublishApprovalsService } from '@api/collections/publish-approvals/services/publish-approvals.service';
import { SYSTEM_WORKFLOW_PRINCIPAL_ID } from '@api/collections/workflows/system-workflow.contract';
import { SystemWorkflowTerminalFailures } from '@api/collections/workflows/system-workflow-policy.util';
import {
  type SystemWorkflowActionRequest,
  type SystemWorkflowGraphDefinition,
  SystemWorkflowRunnerService,
} from '@api/collections/workflows/system-workflow-runner.service';
import { createVersionedWorkflow } from '@api/collections/workflows/workflow-version-definition';
import { XPostingBillingGate } from '@api/common/subscriptions/x-posting-billing-gate.service';
import {
  AgentArtifactReferenceService,
  AgentScopeContextService,
  PostLifecycleService,
  type PublishResult,
  SERVER_TOKENS,
} from '@api/index';
import { ActivityRecorderService } from '@api/services/activity-recording/activity-recorder.service';
import { EmailMediaUrlService } from '@api/services/email-media/email-media-url.service';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import {
  createTestBrand,
  createTestCredential,
  createTestOrganization,
  generateIdString,
} from '@api-test/e2e/e2e-test.utils';
import type { TestDatabaseHelper } from '@api-test/e2e-test.module';
import {
  createTestDatabaseHelper,
  E2ETestModule,
} from '@api-test/e2e-test.module';
import {
  CredentialPlatform,
  PostVisibility,
  ReleaseStatus,
  TargetExecutionState,
} from '@genfeedai/contracts';
import type { IPublishingProviderReadiness } from '@genfeedai/contracts/interfaces';
import type { Prisma } from '@genfeedai/prisma';
import { LoggerService } from '@libs/logger/logger.service';
import { Test, type TestingModule } from '@nestjs/testing';
import { CronPostsService } from '@workers/crons/posts/cron.posts.service';
import { PostFollowUpDeliveryService } from '@workers/services/post-follow-up-delivery.service';
import { PostRepeatSchedulerService } from '@workers/services/post-repeat-scheduler.service';
import { ScheduledPostDeliveryService } from '@workers/services/scheduled-post-delivery.service';
import { ScheduledPostDiscoveryService } from '@workers/services/scheduled-post-discovery.service';
import { ScheduledPostExecutionGuardService } from '@workers/services/scheduled-post-execution-guard.service';
import { ScheduledPostFailureService } from '@workers/services/scheduled-post-failure.service';
import { ScheduledPostSweepLockService } from '@workers/services/scheduled-post-sweep-lock.service';
import { ScheduledPostWorkflowService } from '@workers/services/scheduled-post-workflow.service';
import { assertIsolatedDatabaseUrl } from '../../../scripts/assert-isolated-db-url';

export const ISOLATED_PUBLISH_FAKE_EXTERNAL_PREFIX = 'fake-publish-';

export class CapturingScheduledPostWorkflowQueue {
  readonly jobs: ScheduledPostWorkflowInput[] = [];
  readonly providers: Array<string | undefined> = [];

  async enqueue(
    data: ScheduledPostWorkflowInput,
    options: { publishProvider?: string } = {},
  ): Promise<string> {
    this.jobs.push(data);
    this.providers.push(options.publishProvider);
    return data.operationId ?? data.postId;
  }
}

class InMemorySystemWorkflowRunner {
  readonly actions = new Map<
    string,
    (request: SystemWorkflowActionRequest) => Promise<unknown>
  >();
  readonly workflows = new Map<string, SystemWorkflowGraphDefinition>();
  // Services register their last-resort settlement on init, as on the real runner.
  readonly terminalFailures = new SystemWorkflowTerminalFailures();

  registerAction(
    actionId: string,
    executor: (request: SystemWorkflowActionRequest) => Promise<unknown>,
  ): void {
    this.actions.set(actionId, executor);
  }

  // The lane drives action executors directly, but services still register
  // their graph definitions on init. Mirror the real registry's duplicate
  // guard so a double registration fails here the same way it would in prod.
  registerWorkflow(definition: SystemWorkflowGraphDefinition): void {
    if (this.workflows.has(definition.canonicalId)) {
      throw new Error(
        `Duplicate system workflow definition: ${definition.canonicalId}`,
      );
    }
    this.workflows.set(definition.canonicalId, definition);
  }
}

export class IsolatedFakePublisher {
  readonly published: Array<{ externalId: string; postId: string }> = [];
  readonly refused: Array<{ error: string; postId: string }> = [];

  constructor(
    private readonly prisma: PrismaService,
    private readonly runner: InMemorySystemWorkflowRunner,
  ) {}

  onModuleInit(): void {
    this.runner.registerAction(
      SCHEDULED_POST_ACTION_IDS.DELIVER,
      async (action) => {
        const request = action.input.request as ScheduledPostWorkflowInput;
        // As the real delivery: a claim that found the approval already
        // PUBLISHED hands its result through and never reaches the provider.
        const claim = action.input.claim as
          | { isAlreadyPublished?: boolean; publishedResult?: PublishResult }
          | undefined;
        if (claim?.isAlreadyPublished === true && claim.publishedResult) {
          return claim.publishedResult;
        }
        const row = await this.prisma.post.findFirst({
          where: {
            id: request.postId,
            isDeleted: false,
            organizationId: request.organizationId,
          },
        });
        if (!row) {
          throw new Error(`Scheduled post ${request.postId} was not found`);
        }
        return this.deliverPost(new PostEntity(row));
      },
    );
  }

  async deliverPost(post: PostEntity): Promise<PublishResult> {
    const postId = post.id.toString();
    const externalId = `${ISOLATED_PUBLISH_FAKE_EXTERNAL_PREFIX}${postId}`;
    this.published.push({ externalId, postId });
    await this.prisma.post.update({
      data: {
        externalId,
        publicationDate: new Date(),
        publishedAt: new Date(),
        targetExecutionState: TargetExecutionState.PUBLISHED,
        visibility: PostVisibility.PUBLIC,
      },
      where: { id: postId },
    });
    return {
      executionState: TargetExecutionState.PUBLISHED,
      externalId,
      platform: CredentialPlatform.TWITTER,
      success: true,
      url: `https://example.test/status/${externalId}`,
    };
  }

  /**
   * As the real delivery with no provider receipt on file: nothing recorded
   * means nothing to apply, so the caller falls through to failing the post.
   * This harness never writes a receipt.
   */
  async persistRecordedAcceptedPublish(
    _post: PostEntity,
    _source: ScheduledPostWorkflowInput['source'],
    _workflowExecutionId: string,
  ): Promise<PublishResult | null> {
    return null;
  }

  async failTerminalValidation(
    post: PostEntity,
    error: unknown,
  ): Promise<PublishResult> {
    const postId = post.id.toString();
    const errorMessage =
      error instanceof Error ? error.message : 'Publish validation failed';
    this.refused.push({ error: errorMessage, postId });
    await this.prisma.post.update({
      data: {
        targetExecutionState: TargetExecutionState.FAILED,
      },
      where: { id: postId },
    });
    return {
      error: errorMessage,
      executionState: TargetExecutionState.FAILED,
      externalId: null,
      platform: '',
      success: false,
      url: '',
    };
  }
}

function publishCapableReadiness(
  credentialId: string,
): IPublishingProviderReadiness {
  return {
    appReviewStatus: 'pass',
    callbackUrlStatus: 'pass',
    canSchedule: true,
    credentialId,
    diagnostics: [],
    isRetryable: false,
    permissionScopeStatus: 'pass',
    providerKey: CredentialPlatform.TWITTER,
    quotaStatus: 'unknown',
    state: 'publish_capable',
    tokenFreshness: 'pass',
  };
}

export type IsolatedPublishFixture = {
  brandId: string;
  credentialId: string;
  organizationId: string;
  userId: string;
};

export async function seedIsolatedPublishFixture(
  dbHelper: TestDatabaseHelper,
): Promise<IsolatedPublishFixture> {
  const userId = generateIdString();
  const organizationId = generateIdString();
  const brandId = generateIdString();
  const credentialId = generateIdString();

  await dbHelper.seedCollection('organizations', [
    createTestOrganization({ id: organizationId, userId }),
  ]);
  await dbHelper.seedCollection('brands', [
    createTestBrand({
      id: brandId,
      organizationId,
      userId,
    }),
  ]);
  await dbHelper.seedCollection('credentials', [
    createTestCredential({
      accessToken: 'isolated-publish-access-token',
      brandId,
      externalHandle: '@isolated-publish',
      externalId: `ext-${credentialId}`,
      id: credentialId,
      isConnected: true,
      organizationId,
      platform: 'TWITTER',
      userId,
    }),
  ]);

  return { brandId, credentialId, organizationId, userId };
}

// The real system workflow runner persists a WorkflowExecution row before any
// action runs, and `claim` links the post to it (posts_workflowExecutionId_fkey,
// #5971). The lane drives actions directly, so it persists the same row.
async function ensureWorkflowExecution(
  prisma: PrismaService,
  input: { executionId: string; organizationId: string; userId: string },
): Promise<void> {
  const existing = await prisma.workflowExecution.findUnique({
    where: { id: input.executionId },
  });
  if (existing) {
    return;
  }
  await prisma.user.upsert({
    create: {
      email: `${input.userId}@example.com`,
      handle: input.userId,
      id: input.userId,
    },
    update: {},
    where: { id: input.userId },
  });
  await prisma.$transaction(async (transaction) => {
    const workflow = await createVersionedWorkflow(
      transaction,
      {
        isDeleted: false,
        label: 'Isolated scheduled post publish',
        organizationId: input.organizationId,
        userId: input.userId,
      },
      {},
    );
    await transaction.workflowExecution.create({
      data: {
        id: input.executionId,
        organizationId: input.organizationId,
        userId: input.userId,
        workflowId: workflow.id,
        workflowVersionId: workflow.currentVersionId,
      },
    });
  });
}

export type IsolatedPublishHarness = {
  cronPostsService: CronPostsService;
  dbHelper: TestDatabaseHelper;
  fakePublisher: IsolatedFakePublisher;
  moduleRef: TestingModule;
  postGroupsService: PostGroupsService;
  prisma: PrismaService;
  queue: CapturingScheduledPostWorkflowQueue;
  executeWorkflow(input: ScheduledPostWorkflowInput): Promise<PublishResult>;
};

export async function createIsolatedPublishHarness(): Promise<IsolatedPublishHarness> {
  assertIsolatedDatabaseUrl();

  const queue = new CapturingScheduledPostWorkflowQueue();
  const runner = new InMemorySystemWorkflowRunner();
  const logger = {
    debug: vi.fn(),
    error: vi.fn(),
    log: vi.fn(),
    warn: vi.fn(),
  };

  const moduleConfig = await E2ETestModule.forRoot({
    controllers: [],
    providers: [
      PostGroupContractService,
      PostGroupIdempotencyService,
      PostGroupPersistenceService,
      PostGroupReadinessService,
      PostGroupsService,
      PostLifecycleService,
      TikTokBookingAudienceService,
      {
        // The lane under test is the scheduler, not X billing: every post may go.
        provide: XPostingBillingGate,
        useValue: { check: async () => null },
      },
      AgentArtifactReferenceService,
      CronPostsService,
      {
        provide: PostFollowUpDeliveryService,
        useValue: { deliverDueFollowUps: async () => undefined },
      },
      {
        // One process owns the lane, so the lock is always free.
        provide: ScheduledPostSweepLockService,
        useValue: {
          acquire: async () => ({
            extend: async () => true,
            release: async () => undefined,
          }),
        },
      },
      ScheduledPostDiscoveryService,
      {
        // The operator card's picture is not under test; no media, no link.
        provide: EmailMediaUrlService,
        useValue: { previewUrl: () => null },
      },
      ScheduledPostExecutionGuardService,
      ScheduledPostWorkflowService,
      {
        provide: CredentialPublishingReadinessService,
        useValue: {
          resolveForCredentials: async (
            _tx: unknown,
            _organizationId: string,
            credentialIds: readonly string[],
          ) => {
            const readiness = new Map<string, IPublishingProviderReadiness>();
            for (const credentialId of credentialIds) {
              readiness.set(
                credentialId,
                publishCapableReadiness(credentialId),
              );
            }
            return readiness;
          },
        },
      },
      {
        provide: LoggerService,
        useValue: logger,
      },
      {
        provide: SERVER_TOKENS.logger,
        useValue: logger,
      },
      {
        provide: SERVER_TOKENS.prisma,
        useExisting: PrismaService,
      },
      {
        provide: ScheduledPostWorkflowQueueService,
        useValue: queue,
      },
      {
        provide: SystemWorkflowRunnerService,
        useValue: runner,
      },
      {
        inject: [PrismaService, AgentArtifactReferenceService, LoggerService],
        provide: PublishApprovalsService,
        useFactory: (
          prisma: PrismaService,
          artifactReferenceService: AgentArtifactReferenceService,
          loggerService: LoggerService,
        ) =>
          new PublishApprovalsService(
            prisma,
            artifactReferenceService,
            loggerService,
          ),
      },
      {
        provide: ScheduledPostDeliveryService,
        useFactory: (prisma: PrismaService) =>
          new IsolatedFakePublisher(prisma, runner),
        inject: [PrismaService],
      },
      {
        provide: SERVER_TOKENS.activityRecorder,
        useExisting: ActivityRecorderService,
      },
      {
        provide: ActivityRecorderService,
        useValue: {
          record: vi.fn().mockResolvedValue(undefined),
          recordInTransaction: vi.fn().mockResolvedValue({
            commit: { activities: [], inbox: [], pendingDeliveryIds: [] },
          }),
          afterCommit: vi.fn(),
        },
      },
      {
        provide: ScheduledPostFailureService,
        useValue: { notifyPublishUnverified: vi.fn() },
      },
      {
        provide: AgentScopeContextService,
        useValue: {
          assertConsequentialBoundary: vi.fn().mockResolvedValue(undefined),
          assertResourceBrand: vi.fn(),
        },
      },
      {
        provide: PostRepeatSchedulerService,
        useValue: {
          materializeRecurrence: vi.fn().mockResolvedValue(undefined),
        },
      },
      {
        provide: PostsService,
        useFactory: (prisma: PrismaService) => ({
          // The sweep pages with `where`, `orderBy` and `limit`, so this reads
          // through Prisma exactly as the real service does, minus the count.
          findAll: async (
            query: {
              orderBy?: Prisma.PostOrderByWithRelationInput[];
              where?: Prisma.PostWhereInput;
            },
            options: { limit?: number } = {},
          ) => {
            const rows = await prisma.post.findMany({
              include: {
                publishApproval: {
                  select: {
                    artifactVersionPinId: true,
                    id: true,
                    operationId: true,
                    status: true,
                  },
                },
              },
              ...(query.orderBy ? { orderBy: query.orderBy } : {}),
              take: options.limit ?? 1,
              where: query.where,
            });
            return {
              docs: rows.map((row) => new PostEntity(row)),
              total: rows.length,
            };
          },
        }),
        inject: [PrismaService],
      },
    ],
    useMockGuards: false,
  });

  const moduleRef = await Test.createTestingModule({
    imports: [moduleConfig],
  }).compile();
  await moduleRef.init();

  const fakePublisher = moduleRef.get(ScheduledPostDeliveryService);
  if (!(fakePublisher instanceof IsolatedFakePublisher)) {
    throw new Error(
      'IsolatedFakePublisher was not bound to the worker delivery token',
    );
  }

  const prismaService = moduleRef.get(PrismaService);
  const executeWorkflow = async (
    input: ScheduledPostWorkflowInput,
  ): Promise<PublishResult> => {
    const executionId = `execution-${input.postId}`;
    const userId = input.userId ?? SYSTEM_WORKFLOW_PRINCIPAL_ID;
    await ensureWorkflowExecution(prismaService, {
      executionId,
      organizationId: input.organizationId,
      userId,
    });
    const request = (
      actionInput: Record<string, unknown>,
    ): SystemWorkflowActionRequest => ({
      context: {
        executionId,
        organizationId: input.organizationId,
        runId: `run-${input.postId}`,
        userId,
        workflowId: 'scheduled-post.publish',
        workflowVersionId: `version-${input.postId}`,
      },
      input: actionInput,
      provenance: {
        executionId,
        workflowId: 'scheduled-post.publish',
        workflowLabel: 'Scheduled Post Publishing',
      },
    });
    const claimAction = runner.actions.get(SCHEDULED_POST_ACTION_IDS.CLAIM);
    const deliveryAction = runner.actions.get(
      SCHEDULED_POST_ACTION_IDS.DELIVER,
    );
    const finalizeAction = runner.actions.get(
      SCHEDULED_POST_ACTION_IDS.FINALIZE,
    );
    const failureAction = runner.actions.get(SCHEDULED_POST_ACTION_IDS.FAIL);
    if (!claimAction || !deliveryAction || !finalizeAction || !failureAction) {
      throw new Error('Scheduled post workflow actions were not registered');
    }
    try {
      const claim = await claimAction(request({ request: input }));
      const delivery = await deliveryAction(request({ claim, request: input }));
      return (await finalizeAction(
        request({ claim, delivery, request: input }),
      )) as PublishResult;
    } catch (error: unknown) {
      return (await failureAction(
        request({
          ...input,
          workflowError:
            error instanceof Error ? error.message : 'System workflow failed',
        }),
      )) as PublishResult;
    }
  };

  return {
    cronPostsService: moduleRef.get(CronPostsService),
    dbHelper: createTestDatabaseHelper(moduleRef),
    fakePublisher,
    moduleRef,
    postGroupsService: moduleRef.get(PostGroupsService),
    prisma: moduleRef.get(PrismaService),
    queue,
    executeWorkflow,
  };
}

export async function createDraftRelease(
  harness: IsolatedPublishHarness,
  fixture: IsolatedPublishFixture,
) {
  return harness.postGroupsService.create(
    fixture.organizationId,
    fixture.userId,
    {
      baseContent: 'Isolated publish path proof',
      brandId: fixture.brandId,
      status: ReleaseStatus.DRAFT,
      targets: [
        {
          credentialId: fixture.credentialId,
          platform: CredentialPlatform.TWITTER,
          settings: { replyPolicy: 'everyone' },
        },
      ],
      timezone: 'UTC',
      title: 'Isolated publish',
    },
  );
}

export function requireReleaseTargetId(release: {
  targets?: Array<{ id: string }> | null;
}): string {
  const targetId = release.targets?.[0]?.id;
  if (!targetId) {
    throw new Error(
      'Isolated publish fixture did not persist a channel target',
    );
  }
  return targetId;
}
