import { AsyncLocalStorage } from 'node:async_hooks';
import { AgentArtifactReferenceService } from '@api/agent-artifacts/agent-artifact-reference.service';
import { BrandsService } from '@api/collections/brands/services/brands.service';
import { TikTokBookingAudienceService } from '@api/collections/credentials/services/tiktok-booking-audience.service';
import { createFakeTikTok } from '@api/collections/credentials/services/tiktok-booking-audience.testing';
import type { OnboardingCreditGrantsService } from '@api/collections/credits/services/onboarding-credit-grants.service';
import { HarnessProfilesService } from '@api/collections/harness-profiles/services/harness-profiles.service';
import { PostsService } from '@api/collections/posts/services/posts.service';
import { PublishApprovalsService } from '@api/collections/publish-approvals/services/publish-approvals.service';
import { PostLifecycleService } from '@api/post-lifecycle/post-lifecycle.service';
import { ActivityRecorderService } from '@api/services/activity-recording/activity-recorder.service';
import { AutonomousPublishPolicyService } from '@api/services/autonomous-publishing/autonomous-publish-policy.service';
import type { CacheService } from '@api/services/cache/cache.service';
import { HarnessReviewFeedbackService } from '@api/services/harness/harness-review-feedback.service';
import type { DraftsReadyNotificationService } from '@api/services/notifications/drafts-ready/drafts-ready-notification.service';
import type { NotificationsPublisherService } from '@api/services/notifications/publisher/notifications-publisher.service';
import type { WorkflowNotificationQueueService } from '@api/services/notifications/workflow-notifications/workflow-notification-queue.service';
import { TurboRunService } from '@api/services/turbo-run/turbo-run.service';
import { TurboRunCreationService } from '@api/services/turbo-run/turbo-run-creation.service';
import type { TurboRunProcessingService } from '@api/services/turbo-run/turbo-run-processing.service';
import { TurboRunReviewService } from '@api/services/turbo-run/turbo-run-review.service';
import type { TurboRunReviewLockService } from '@api/services/turbo-run/turbo-run-review-lock';
import { TurboRunSummaryService } from '@api/services/turbo-run/turbo-run-summary.service';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import {
  createInMemoryPrisma,
  createInMemoryTables,
  type InMemoryTablesOptions,
  type Row,
} from '@api/shared/testing/in-memory-tables';
import {
  ContentFormat,
  CredentialPlatform,
  MemberRole,
  PostStatus,
  TargetExecutionState,
  TurboRunItemStatus,
  TurboRunStatus,
  toPrismaCredentialPlatform,
} from '@genfeedai/contracts';
import type { MediaAssessmentReason } from '@genfeedai/contracts/api-types/contracts';
import type { IMediaPublishGate } from '@genfeedai/contracts/interfaces';
import { createMockLogger } from '@libs/logger/logger.mock';

export const ORG = 'org-1';
export const OTHER_ORG = 'org-2';
export const BRAND = 'brand-1';
export const MEMBER = 'user-1';
export const CREDENTIAL = 'credential-1';
/** A publish date no test run reaches. */
export const LATER = '2099-07-14T10:00:00.000Z';

const RELATIONS: NonNullable<InMemoryTablesOptions['relations']> = {
  agentStrategy: {
    brand: { from: 'brandId', table: 'brand', to: 'id' },
    organization: { from: 'organizationId', table: 'organization', to: 'id' },
  },
  ingredient: {
    postLinks: {
      from: 'id',
      isMany: true,
      table: 'postIngredient',
      to: 'ingredientId',
    },
  },
  member: {
    brands: { from: 'id', isMany: true, table: 'memberBrand', to: 'memberId' },
    organization: { from: 'organizationId', table: 'organization', to: 'id' },
    role: { from: 'roleId', table: 'role', to: 'id' },
    user: { from: 'userId', table: 'user', to: 'id' },
  },
  organization: {
    apiKeys: {
      from: 'id',
      isMany: true,
      table: 'apiKey',
      to: 'organizationId',
    },
  },
  post: {
    children: { from: 'id', isMany: true, table: 'post', to: 'parentId' },
    ingredientLinks: {
      from: 'id',
      isMany: true,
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
  },
  postIngredient: {
    ingredient: { from: 'ingredientId', table: 'ingredient', to: 'id' },
  },
  turboRun: {
    turboRunItems: {
      from: 'id',
      isMany: true,
      table: 'turboRunItem',
      to: 'turboRunId',
    },
  },
  turboRunItem: {
    turboRun: { from: 'turboRunId', table: 'turboRun', to: 'id' },
  },
};

/** A collaborator the specs never reach. */
const unused = <T>(): T => ({}) as T;

type TurboRunWorldOptions = {
  defaults?: InMemoryTablesOptions['defaults'];
  relations?: InMemoryTablesOptions['relations'];
};

/**
 * The turbo run services with their real collaborators (post lifecycle,
 * publish approvals, version pins, autonomy policy, activity recorder, brand
 * feedback, posts) on in-memory tables. The queue, the cache, the review lock,
 * the media judge and the notification sender are fakes that record.
 */
export function createTurboRunWorld({
  defaults = {},
  relations = {},
}: TurboRunWorldOptions = {}) {
  const tables = createInMemoryTables({
    defaults: {
      post: {
        parentId: null,
        retryCount: 0,
        reviewDecision: null,
        status: PostStatus.DRAFT,
      },
      publishApproval: { statusTransitions: [] },
      turboRun: { config: {} },
      turboRunItem: { assigneeId: null, reviewDecision: null },
      ...defaults,
    },
    relations: { ...RELATIONS, ...relations },
    unique: {
      contentVersionPin: ['organizationId', 'idempotencyKey'],
      postIngredient: ['postId', 'ingredientId'],
      publishApproval: ['organizationId', 'postId', 'scopeDigest'],
    },
  });
  const world = {
    /** What the media judge finds wrong with any attached media. */
    mediaReasons: [] as MediaAssessmentReason[],
    /** Runs while a review lock is being acquired, before the operation. */
    onReviewLock: (): void => {},
    /** Runs before each query, as `turboRun.updateMany`; throw to fail it. */
    onQuery: (_statement: string, _args: Row): void => {},
  };
  /** Each statement that reached the database; `tx:` marks a transaction. */
  const statements: string[] = [];
  const prisma = createInMemoryPrisma(tables, {
    // Row locks and advisory locks; the in-memory transactions already serialize.
    methods: { $executeRaw: async () => 1, $queryRaw: async () => [] },
    onQuery: (statement, args, isInTransaction) => {
      statements.push(isInTransaction ? `tx:${statement}` : statement);
      world.onQuery(statement, args);
    },
  }) as PrismaService;
  const logger = createMockLogger();

  const cached = new Map<string, unknown>();
  const held = new Set<string>();
  const cache = {
    acquireLock: async (key: string) => {
      if (held.has(key)) return false;
      held.add(key);
      return true;
    },
    get: async (key: string) => cached.get(key) ?? null,
    invalidateByTags: async () => 0,
    releaseLock: async (key: string) => {
      held.delete(key);
    },
    set: async (key: string, value: unknown) => {
      cached.set(key, value);
      return true;
    },
    withLock: async <T>(key: string, operation: () => Promise<T>) => {
      if (held.has(key)) return null;
      held.add(key);
      try {
        return await operation();
      } finally {
        held.delete(key);
      }
    },
  } as unknown as CacheService;

  /** The review runs each operation locked, oldest first. */
  const reviewLocks: { organizationId: string; turboRunIds: string[] }[] = [];
  // One at a time, as the advisory lock is; a nested run already holds it.
  const holdsLock = new AsyncLocalStorage<true>();
  let lockQueue: Promise<unknown> = Promise.resolve();
  const locks = {
    assertActive: () => {},
    run: async <T>(
      turboRunIds: string[],
      organizationId: string,
      operation: () => Promise<T>,
    ) => {
      reviewLocks.push({ organizationId, turboRunIds });
      world.onReviewLock();
      if (holdsLock.getStore()) return operation();
      const turn = lockQueue.then(() => holdsLock.run(true, operation));
      lockQueue = turn.catch(() => undefined);
      return turn;
    },
  } as unknown as TurboRunReviewLockService;

  const gate: IMediaPublishGate = {
    assessPublishMedia: async () => ({
      isBlocking: world.mediaReasons.length > 0,
      isPerceptionPending: false,
      reasons: world.mediaReasons,
      warnings: [],
    }),
    evaluatePublishReadiness: async () => ({
      checkedAt: new Date().toISOString(),
      diagnostics: [],
      isBlocked: false,
    }),
  };

  const recorder = new ActivityRecorderService(
    prisma,
    {
      enqueue: async () => {},
    } as unknown as WorkflowNotificationQueueService,
    {
      publishActivity: async () => {},
    } as unknown as NotificationsPublisherService,
    logger,
  );
  const lifecycle = new PostLifecycleService(prisma, logger, recorder);
  const pins = new AgentArtifactReferenceService(prisma, logger);
  const approvals = new PublishApprovalsService(prisma, pins, logger, gate);
  const policy = new AutonomousPublishPolicyService(prisma, recorder);
  const summary = new TurboRunSummaryService(prisma, approvals);
  const feedback = new HarnessReviewFeedbackService(
    logger,
    new HarnessProfilesService(prisma, logger),
  );
  const tiktok = createFakeTikTok(tables);
  const tiktokAudience = new TikTokBookingAudienceService(
    prisma,
    logger,
    tiktok.moduleRef,
  );
  const review = new TurboRunReviewService(
    prisma,
    logger,
    pins,
    lifecycle,
    approvals,
    summary,
    policy,
    recorder,
    locks,
    tiktokAudience,
    feedback,
  );
  const posts = new PostsService(
    prisma,
    logger,
    {
      completeMissions: async () => {},
    } as unknown as OnboardingCreditGrantsService,
    cache,
    undefined,
    approvals,
    undefined,
    lifecycle,
    tiktokAudience,
  );
  // Brand lookups read one row; its other collaborators stay untouched.
  const brands = new BrandsService(
    prisma,
    logger,
    cache,
    unused(),
    unused(),
    unused(),
    unused(),
    unused(),
    unused(),
    unused(),
    unused(),
    unused(),
    unused(),
    unused(),
    unused(),
  );
  /** The "drafts are ready" messages that were sent. */
  const draftsReady: Row[] = [];
  const creation = new TurboRunCreationService(
    prisma,
    logger,
    brands,
    posts,
    cache,
    summary,
    {
      notifyDraftsReady: async (message: Row) => {
        draftsReady.push(message);
      },
    } as unknown as DraftsReadyNotificationService,
  );
  const runs = new TurboRunService(
    creation,
    {} as TurboRunProcessingService,
    review,
  );

  const seed = tables.insert;
  // Proactive onboarding: paid-start admission on Genfeed Cloud lets it publish.
  seed('organization', {
    id: ORG,
    isProactiveOnboarding: true,
    slug: 'acme',
    userId: MEMBER,
  });
  seed('role', { id: 'role-1', key: MemberRole.CREATOR });
  seed('user', {
    avatar: null,
    firstName: 'Ada',
    handle: 'ada',
    id: MEMBER,
    lastName: 'Lovelace',
    name: null,
  });
  seed('member', {
    id: 'member-1',
    isActive: true,
    organizationId: ORG,
    roleId: 'role-1',
    userId: MEMBER,
  });
  // The brands this member may publish to on Genfeed Cloud.
  seed('memberBrand', {
    id: BRAND,
    memberId: 'member-1',
    organizationId: ORG,
  });
  seed('brand', {
    agentConfig: {},
    id: BRAND,
    organizationId: ORG,
    slug: 'north',
  });
  seed('credential', {
    brandId: BRAND,
    id: CREDENTIAL,
    isConnected: true,
    organizationId: ORG,
    platform: toPrismaCredentialPlatform(CredentialPlatform.TWITTER),
  });

  /** A tweet draft with one image, as a finished review item leaves it. */
  const seedPost = (id: string, overrides: Row = {}) => {
    const organizationId = String(overrides.organizationId ?? ORG);
    seed('ingredient', {
      category: 'IMAGE',
      id: `image-${id}`,
      organizationId,
    });
    seed('postIngredient', {
      ingredientId: `image-${id}`,
      organizationId,
      position: 0,
      postId: id,
    });
    return seed('post', {
      agentContextVersion: 1,
      brandId: BRAND,
      category: 'image',
      credentialId: CREDENTIAL,
      description: 'Caption',
      id,
      organizationId,
      platform: CredentialPlatform.TWITTER,
      status: PostStatus.DRAFT,
      targetExecutionState: TargetExecutionState.DRAFT,
      timezone: 'UTC',
      userId: MEMBER,
      ...overrides,
    });
  };

  /** A finished review item; override to make it anything else. */
  const item = (id: string, overrides: Row = {}): Row => ({
    caption: 'Caption',
    format: ContentFormat.IMAGE,
    id,
    platform: 'twitter',
    status: TurboRunItemStatus.COMPLETED,
    ...overrides,
  });

  /** A run with its items as typed rows. */
  const seedRun = (id: string, items: Row[], overrides: Row = {}) => {
    const run = seed('turboRun', {
      brandId: BRAND,
      id,
      organizationId: ORG,
      status: TurboRunStatus.COMPLETED.toUpperCase(),
      userId: MEMBER,
      ...overrides,
    });
    for (const data of items)
      seed('turboRunItem', {
        assigneeId: data.assigneeId ?? null,
        brandId: run.brandId,
        data: structuredClone(data),
        id: data.id,
        organizationId: run.organizationId,
        reviewDecision: data.reviewDecision
          ? String(data.reviewDecision).toUpperCase()
          : null,
        status: data.status,
        turboRunId: id,
      });
    return run;
  };

  const rows = (table: string): readonly Row[] => tables.table(table);
  const row = (table: string, id: string): Row => {
    const found = rows(table).find((candidate) => candidate.id === id);
    if (!found) throw new Error(`No ${table} ${id}`);
    return found;
  };

  return {
    approvals,
    brands,
    cache,
    creation,
    draftsReady,
    feedback,
    item,
    lifecycle,
    logger,
    locks,
    policy,
    posts,
    prisma,
    review,
    reviewLocks,
    row,
    rows,
    /** The stored review item, as the run's typed row holds it. */
    reviewItem: (id: string) => row('turboRunItem', id).data as Row,
    runs,
    seed,
    seedPost,
    seedRun,
    statements,
    summary,
    tables,
    /** What TikTok answers; an account it was given no levels for is unreachable. */
    tiktok,
    world,
  };
}

export type TurboRunWorld = ReturnType<typeof createTurboRunWorld>;
