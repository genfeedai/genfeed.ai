import {
  getActionOriginContext,
  runWithActionOrigin,
} from '@api/action-origin/action-origin.context';
import { YoutubeAppOnlyException } from '@api/action-origin/youtube-app-only.policy';
import {
  IN_APP_CALLERS,
  OUTSIDE_CALLERS,
} from '@api/action-origin/youtube-app-only.testing';
import {
  OWNED_INBOX_POST_ORDER_BY,
  publicYoutubeInboxPostFilter,
} from '@api/collections/posts/services/post-publication-capture.filters';
import {
  TWITTER_DM_REASON,
  X_DM_RECONNECT_REASON,
} from '@api/collections/social-inbox/services/social-inbox.helpers';
import { SocialInboxService } from '@api/collections/social-inbox/services/social-inbox.service';
import {
  SocialInboxProviderError,
  type SocialWorkflowReplyInput,
} from '@api/collections/social-inbox/services/social-inbox.types';
import { SocialInboxActionService } from '@api/collections/social-inbox/services/social-inbox-action.service';
import { SocialInboxDmSenderService } from '@api/collections/social-inbox/services/social-inbox-dm-sender.service';
import { SocialInboxFacebookIngestionService } from '@api/collections/social-inbox/services/social-inbox-facebook-ingestion.service';
import { SocialInboxIngestionService } from '@api/collections/social-inbox/services/social-inbox-ingestion.service';
import { SocialInboxQueryService } from '@api/collections/social-inbox/services/social-inbox-query.service';
import { SocialInboxReadStateService } from '@api/collections/social-inbox/services/social-inbox-read-state.service';
import { SocialInboxRealtimeService } from '@api/collections/social-inbox/services/social-inbox-realtime.service';
import { SocialInboxReplySenderService } from '@api/collections/social-inbox/services/social-inbox-reply-sender.service';
import { SocialInboxThreadsIngestionService } from '@api/collections/social-inbox/services/social-inbox-threads-ingestion.service';
import { YoutubeMemberApprovalRequiredException } from '@api/publish-approvals/youtube-member-approval';
import {
  X_CREDITS_DEPLETED_ERROR,
  X_RATE_LIMIT_ERROR,
} from '@api/services/integrations/twitter/utils/twitter-api-error.util';
import { expectCloudGuardPasses } from '@api/shared/testing/cloud-guard-assertions';
import { createSystemWorkflowRunnerMock } from '@api/shared/testing/system-workflow-runner-mock';
import { getActionDefinition } from '@genfeedai/actions';
import {
  ActionOrigin,
  MemberRole,
  Platform,
  SocialConversationType,
} from '@genfeedai/contracts';
import { CredentialPlatform } from '@genfeedai/prisma';
import { compileActionContract } from '@genfeedai/workflows/engine';
import { asConfigService } from '@libs/config/config.mock';
import { runWithTenantContext } from '@libs/prisma/tenant-context';
import {
  BadGatewayException,
  BadRequestException,
  ConflictException,
  ForbiddenException,
} from '@nestjs/common';
import * as Sentry from '@sentry/nestjs';

const runtime = vi.hoisted(() => ({ cloud: false }));
vi.mock('@genfeedai/config', async (original) => ({
  ...(await original<typeof import('@genfeedai/config')>()),
  isCloudDeployment: () => runtime.cloud,
}));

vi.mock('@sentry/nestjs', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@sentry/nestjs')>()),
  captureException: vi.fn(),
}));

type StoreConversation = {
  id: string;
  organizationId: string;
  userId: string | null;
  brandId: string | null;
  credentialId: string | null;
  postId: string | null;
  platform: string;
  conversationType: string;
  externalConversationId: string | null;
  externalThreadId: string | null;
  externalParentId: string | null;
  sourceContentId: string | null;
  sourceContentUrl: string | null;
  sourceContentTitle: string | null;
  sourceContentType: string | null;
  accountExternalId: string | null;
  accountHandle: string | null;
  accountName: string | null;
  participantExternalId: string | null;
  participantHandle: string | null;
  participantName: string | null;
  participantAvatarUrl: string | null;
  status: string;
  priority: string;
  unreadCount: number;
  inboundSequence: number;
  needsReview: boolean;
  automationState: string;
  assignedOwnerId: string | null;
  tags: string[];
  isInboxVisible: boolean;
  latestMessageText: string | null;
  latestMessageAt: Date | null;
  lastInboundAt: Date | null;
  lastOutboundAt: Date | null;
  availability: Record<string, unknown>;
  metadata: Record<string, unknown>;
  isDeleted: boolean;
  createdAt: Date;
  updatedAt: Date;
};

type StoreMessage = {
  id: string;
  isInboxVisible: boolean;
  origin: string | null;
  publishedAt: Date | null;
  sourcePostId: string | null;
  conversationId: string;
  organizationId: string;
  userId: string | null;
  brandId: string | null;
  credentialId: string | null;
  postId: string | null;
  platform: string;
  direction: string;
  messageType: string;
  body: string;
  externalMessageId: string | null;
  externalParentMessageId: string | null;
  senderExternalId: string | null;
  senderHandle: string | null;
  senderName: string | null;
  senderAvatarUrl: string | null;
  authorRole: string | null;
  status: string;
  sourceUrl: string | null;
  idempotencyKey: string | null;
  workflowRunId: string | null;
  workflowTriggerStatus: string | null;
  workflowTriggerJobId: string | null;
  workflowTriggerError: string | null;
  workflowTriggerAttemptedAt: Date | null;
  workflowTriggerQueuedAt: Date | null;
  actionProvenance: Record<string, unknown>;
  failureReason: string | null;
  metadata: Record<string, unknown>;
  isDeleted: boolean;
  createdAt: Date;
  updatedAt: Date;
};

type StoreCredential = {
  brandId: string;
  externalId: string | null;
  grantedScopes: string[];
  id: string;
  isConnected: boolean;
  isDeleted: boolean;
  organizationId: string;
  platform: CredentialPlatform;
};

type StorePost = {
  brandId: string;
  credentialId: string;
  description: string;
  externalId: string;
  id: string;
  isDeleted: boolean;
  organizationId: string;
  platform: string;
  source: string | null;
  status: string;
};

type PrismaMock = {
  $transaction: ReturnType<typeof vi.fn>;
  member: { findFirst: ReturnType<typeof vi.fn> };
  credential: {
    findFirst: ReturnType<typeof vi.fn>;
    findMany: ReturnType<typeof vi.fn>;
  };
  post: { findMany: ReturnType<typeof vi.fn> };
  sourcePost: { findMany: ReturnType<typeof vi.fn> };
  socialConversation: {
    count: ReturnType<typeof vi.fn>;
    create: ReturnType<typeof vi.fn>;
    findFirst: ReturnType<typeof vi.fn>;
    findMany: ReturnType<typeof vi.fn>;
    update: ReturnType<typeof vi.fn>;
    updateMany: ReturnType<typeof vi.fn>;
  };
  socialMessage: {
    count: ReturnType<typeof vi.fn>;
    create: ReturnType<typeof vi.fn>;
    createMany: ReturnType<typeof vi.fn>;
    findFirst: ReturnType<typeof vi.fn>;
    findMany: ReturnType<typeof vi.fn>;
    update: ReturnType<typeof vi.fn>;
    updateMany: ReturnType<typeof vi.fn>;
  };
};

type TestContext = {
  cacheService: {
    acquireOwnedClaim: ReturnType<typeof vi.fn>;
    generateKey: (namespace: string, ...parts: string[]) => string;
    releaseOwnedClaim: ReturnType<typeof vi.fn>;
  };
  conversations: StoreConversation[];
  credentials: StoreCredential[];
  logger: {
    error: ReturnType<typeof vi.fn>;
    warn: ReturnType<typeof vi.fn>;
  };
  messages: StoreMessage[];
  posts: StorePost[];
  systemWorkflowRunner: ReturnType<typeof createSystemWorkflowRunnerMock>;
  notificationsPublisher: {
    emit: ReturnType<typeof vi.fn>;
  };
  facebookInboxService: {
    ensureWebhookSubscription: ReturnType<typeof vi.fn>;
    listMessengerThreads: ReturnType<typeof vi.fn>;
    listPageComments: ReturnType<typeof vi.fn>;
    sendMessengerMessage: ReturnType<typeof vi.fn>;
  };
  facebookService: {
    postComment: ReturnType<typeof vi.fn>;
  };
  threadsReplyService: {
    listReplies: ReturnType<typeof vi.fn>;
    replyTo: ReturnType<typeof vi.fn>;
  };
  instagramService: {
    listConversations: ReturnType<typeof vi.fn>;
    listMediaComments: ReturnType<typeof vi.fn>;
    replyToComment: ReturnType<typeof vi.fn>;
    sendDirectMessage: ReturnType<typeof vi.fn>;
    sendPrivateReply: ReturnType<typeof vi.fn>;
  };
  linkedInService: {
    listDirectMessages: ReturnType<typeof vi.fn>;
    listPostComments: ReturnType<typeof vi.fn>;
    replyToComment: ReturnType<typeof vi.fn>;
  };
  prisma: PrismaMock;
  queueService: {
    queueTriggerEvent: ReturnType<typeof vi.fn>;
  };
  service: SocialInboxService;
  settings: Record<string, string>;
  socialReplyNotifications: {
    markConversationRepliesRead: ReturnType<typeof vi.fn>;
  };
  twitterService: {
    buildTweetUrl: ReturnType<typeof vi.fn>;
    listDirectMessages: ReturnType<typeof vi.fn>;
    listMentions: ReturnType<typeof vi.fn>;
    listPostReplies: ReturnType<typeof vi.fn>;
    postTweet: ReturnType<typeof vi.fn>;
  };
  youtubeService: {
    listVideoComments: ReturnType<typeof vi.fn>;
    postCommentReply: ReturnType<typeof vi.fn>;
  };
};

/** Resolves a relation filter key (e.g. a message's `conversation`) to its row. */
type RelationResolvers = Record<
  string,
  (item: Record<string, unknown>) => Record<string, unknown> | undefined
>;

function matchesWhere<T extends Record<string, unknown>>(
  item: T,
  where: Record<string, unknown> = {},
  relations: RelationResolvers = {},
): boolean {
  return Object.entries(where).every(([key, value]) => {
    if (value === undefined) {
      return true;
    }

    if (key === 'OR' && Array.isArray(value)) {
      return value.some((clause) =>
        matchesWhere(item, clause as Record<string, unknown>, relations),
      );
    }

    if (key === 'AND' && Array.isArray(value)) {
      return value.every((clause) =>
        matchesWhere(item, clause as Record<string, unknown>, relations),
      );
    }

    const resolveRelation = relations[key];
    if (resolveRelation) {
      const related = resolveRelation(item);
      return Boolean(
        related &&
          matchesWhere(related, value as Record<string, unknown>, relations),
      );
    }

    if (typeof value === 'object' && value !== null) {
      const operator = value as Record<string, unknown>;
      if ('not' in operator) {
        return item[key] !== operator.not;
      }
      if ('gt' in operator) {
        if (typeof operator.gt === 'string') {
          return String(item[key]) > operator.gt;
        }
        return Number(item[key]) > Number(operator.gt);
      }
      if ('gte' in operator) {
        return Number(item[key]) >= Number(operator.gte);
      }
      if ('lt' in operator) {
        return Number(item[key]) < Number(operator.lt);
      }
      if ('lte' in operator) {
        return item[key] != null && Number(item[key]) <= Number(operator.lte);
      }
      if ('in' in operator && Array.isArray(operator.in)) {
        return operator.in.includes(item[key]);
      }
      if ('has' in operator && Array.isArray(item[key])) {
        return (item[key] as unknown[]).includes(operator.has);
      }
      if ('contains' in operator && typeof item[key] === 'string') {
        return (item[key] as string)
          .toLowerCase()
          .includes(String(operator.contains).toLowerCase());
      }
    }

    return item[key] === value;
  });
}

/** Mirrors Prisma's numeric field update operators for the counter columns. */
function resolveCounterUpdate(current: number, nextValue: unknown): number {
  if (nextValue && typeof nextValue === 'object') {
    const operator = nextValue as { decrement?: number; increment?: number };
    if (typeof operator.increment === 'number') {
      return current + operator.increment;
    }
    if (typeof operator.decrement === 'number') {
      return current - operator.decrement;
    }
    return current;
  }
  return typeof nextValue === 'number' ? nextValue : current;
}

/**
 * A YouTube reply goes out only for a member who asked in the app, so these
 * tests act as one unless a test sets another origin (YouTube API policy III.I.15).
 */
class MemberSocialInboxService extends SocialInboxService {
  private static asMember<T>(work: () => T): T {
    const current = getActionOriginContext();
    return runWithActionOrigin(
      current.origin === ActionOrigin.UNKNOWN
        ? { origin: ActionOrigin.UI }
        : current,
      work,
    );
  }

  override postReply(...args: Parameters<SocialInboxService['postReply']>) {
    return MemberSocialInboxService.asMember(() => super.postReply(...args));
  }

  override approveDraft(
    ...args: Parameters<SocialInboxService['approveDraft']>
  ) {
    return MemberSocialInboxService.asMember(() => super.approveDraft(...args));
  }
}

/** Holds every registered action's real output to its published contract. */
function enforceOutputContracts(
  runner: ReturnType<typeof createSystemWorkflowRunnerMock>,
) {
  for (const [actionId, execute] of runner.executors) {
    const action = getActionDefinition(actionId);
    if (!action) throw new Error(`Missing action ${actionId}`);
    const contract = compileActionContract(actionId, {
      inputSchema: action.inputSchema as Readonly<Record<string, unknown>>,
      outputSchema: action.outputSchema as Readonly<Record<string, unknown>>,
    });
    runner.executors.set(actionId, async (request) => {
      const output = await execute(request);
      contract.validateOutput(output, {
        nodeId: 'node',
        runId: 'run',
        workflowId: 'workflow',
        workflowVersionId: 'version',
      });
      return output;
    });
  }
}

function createContext(): TestContext {
  const settings: Record<string, string> = {};
  const conversations: StoreConversation[] = [];
  const messages: StoreMessage[] = [];
  const credentials: StoreCredential[] = [];
  const posts: StorePost[] = [];
  const relations: RelationResolvers = {
    conversation: (message) =>
      conversations.find((item) => item.id === message.conversationId),
    credential: (row) =>
      credentials.find((item) => item.id === row.credentialId),
  };
  let conversationCounter = 0;
  let messageCounter = 0;

  const prisma = {
    $transaction: vi.fn(),
    member: { findFirst: vi.fn().mockResolvedValue(null) },
    credential: {
      findFirst: vi
        .fn()
        .mockImplementation(({ where }) =>
          Promise.resolve(
            credentials.find((item) => matchesWhere(item, where)) ?? null,
          ),
        ),
      findMany: vi
        .fn()
        .mockImplementation(({ where }) =>
          Promise.resolve(
            credentials.filter((item) => matchesWhere(item, where)),
          ),
        ),
    },
    post: {
      findMany: vi
        .fn()
        .mockImplementation(({ where }) =>
          Promise.resolve(
            posts.filter((item) => matchesWhere(item, where, relations)),
          ),
        ),
    },
    sourcePost: { findMany: vi.fn().mockResolvedValue([]) },
    socialConversation: {
      count: vi
        .fn()
        .mockImplementation(({ where }) =>
          Promise.resolve(
            conversations.filter((item) => matchesWhere(item, where, relations))
              .length,
          ),
        ),
      create: vi.fn().mockImplementation(({ data }) => {
        const now = new Date();
        const conversation: StoreConversation = {
          accountExternalId: data.accountExternalId ?? null,
          accountHandle: data.accountHandle ?? null,
          accountName: data.accountName ?? null,
          assignedOwnerId: data.assignedOwnerId ?? null,
          automationState: data.automationState ?? 'manual',
          availability: data.availability ?? {},
          brandId: data.brandId ?? null,
          conversationType: data.conversationType ?? 'comment',
          createdAt: data.createdAt ?? now,
          credentialId: data.credentialId ?? null,
          externalConversationId: data.externalConversationId ?? null,
          externalParentId: data.externalParentId ?? null,
          externalThreadId: data.externalThreadId ?? null,
          id: `conversation-${++conversationCounter}`,
          inboundSequence: data.inboundSequence ?? 0,
          isDeleted: false,
          isInboxVisible: data.isInboxVisible ?? true,
          lastInboundAt: data.lastInboundAt ?? null,
          lastOutboundAt: data.lastOutboundAt ?? null,
          latestMessageAt: data.latestMessageAt ?? null,
          latestMessageText: data.latestMessageText ?? null,
          metadata: data.metadata ?? {},
          needsReview: data.needsReview ?? false,
          organizationId: data.organizationId,
          participantAvatarUrl: data.participantAvatarUrl ?? null,
          participantExternalId: data.participantExternalId ?? null,
          participantHandle: data.participantHandle ?? null,
          participantName: data.participantName ?? null,
          platform: data.platform,
          postId: data.postId ?? null,
          priority: data.priority ?? 'normal',
          sourceContentId: data.sourceContentId ?? null,
          sourceContentTitle: data.sourceContentTitle ?? null,
          sourceContentType: data.sourceContentType ?? null,
          sourceContentUrl: data.sourceContentUrl ?? null,
          status: data.status ?? 'open',
          tags: data.tags ?? [],
          unreadCount: data.unreadCount ?? 0,
          updatedAt: data.updatedAt ?? now,
          userId: data.userId ?? null,
        };
        conversations.push(conversation);
        return Promise.resolve(conversation);
      }),
      findFirst: vi
        .fn()
        .mockImplementation(({ where }) =>
          Promise.resolve(
            conversations.find((item) =>
              matchesWhere(item, where, relations),
            ) ?? null,
          ),
        ),
      findMany: vi.fn().mockImplementation(({ orderBy, take, where }) => {
        const matched = conversations.filter((item) =>
          matchesWhere(item, where, relations),
        );
        if (orderBy?.id === 'asc') {
          matched.sort((left, right) => (left.id < right.id ? -1 : 1));
        }
        return Promise.resolve(
          typeof take === 'number' ? matched.slice(0, take) : matched,
        );
      }),
      update: vi.fn().mockImplementation(({ data, where }) => {
        const conversation = conversations.find((item) => item.id === where.id);
        if (!conversation) {
          throw new Error('conversation not found');
        }
        Object.assign(conversation, {
          ...data,
          inboundSequence: resolveCounterUpdate(
            conversation.inboundSequence,
            data.inboundSequence,
          ),
          unreadCount: resolveCounterUpdate(
            conversation.unreadCount,
            data.unreadCount,
          ),
        });
        return Promise.resolve(conversation);
      }),
      updateMany: vi.fn().mockImplementation(({ data, where }) => {
        const matched = conversations.filter((item) =>
          matchesWhere(item, where, relations),
        );
        for (const conversation of matched) {
          Object.assign(conversation, {
            ...data,
            inboundSequence: resolveCounterUpdate(
              conversation.inboundSequence,
              data.inboundSequence,
            ),
            unreadCount: resolveCounterUpdate(
              conversation.unreadCount,
              data.unreadCount,
            ),
            updatedAt: new Date(),
          });
        }
        return Promise.resolve({ count: matched.length });
      }),
    },
    socialMessage: {
      count: vi
        .fn()
        .mockImplementation(({ where }) =>
          Promise.resolve(
            messages.filter((item) => matchesWhere(item, where, relations))
              .length,
          ),
        ),
      create: vi.fn().mockImplementation(({ data }) => {
        if (
          data.idempotencyKey &&
          messages.some(
            (item) =>
              item.organizationId === data.organizationId &&
              item.idempotencyKey === data.idempotencyKey,
          )
        ) {
          throw Object.assign(new Error('Unique constraint violation'), {
            code: 'P2002',
          });
        }

        const now = new Date();
        const message: StoreMessage = {
          actionProvenance: data.actionProvenance ?? {},
          authorRole: data.authorRole ?? null,
          body: data.body,
          brandId: data.brandId ?? null,
          conversationId: data.conversationId,
          createdAt: data.createdAt ?? now,
          credentialId: data.credentialId ?? null,
          direction: data.direction,
          externalMessageId: data.externalMessageId ?? null,
          externalParentMessageId: data.externalParentMessageId ?? null,
          failureReason: data.failureReason ?? null,
          id: `message-${++messageCounter}`,
          idempotencyKey: data.idempotencyKey ?? null,
          isDeleted: false,
          isInboxVisible: data.isInboxVisible ?? true,
          messageType: data.messageType ?? 'comment',
          metadata: data.metadata ?? {},
          organizationId: data.organizationId,
          origin: data.origin ?? null,
          platform: data.platform,
          postId: data.postId ?? null,
          publishedAt: data.publishedAt ?? null,
          senderAvatarUrl: data.senderAvatarUrl ?? null,
          senderExternalId: data.senderExternalId ?? null,
          senderHandle: data.senderHandle ?? null,
          senderName: data.senderName ?? null,
          sourcePostId: data.sourcePostId ?? null,
          sourceUrl: data.sourceUrl ?? null,
          status: data.status ?? 'received',
          updatedAt: data.updatedAt ?? now,
          userId: data.userId ?? null,
          workflowRunId: data.workflowRunId ?? null,
          workflowTriggerAttemptedAt: data.workflowTriggerAttemptedAt ?? null,
          workflowTriggerError: data.workflowTriggerError ?? null,
          workflowTriggerJobId: data.workflowTriggerJobId ?? null,
          workflowTriggerQueuedAt: data.workflowTriggerQueuedAt ?? null,
          workflowTriggerStatus: data.workflowTriggerStatus ?? null,
        };
        messages.push(message);
        return Promise.resolve(message);
      }),
      createMany: vi.fn().mockImplementation(async ({ data }) => {
        const isStored = messages.some(
          (item) =>
            item.organizationId === data.organizationId &&
            item.brandId === data.brandId &&
            item.platform === data.platform &&
            item.externalMessageId === data.externalMessageId,
        );
        if (isStored) return { count: 0 };
        await prisma.socialMessage.create({ data });
        return { count: 1 };
      }),
      findFirst: vi.fn().mockImplementation(({ orderBy, select, where }) => {
        const matched = messages.filter((item) =>
          matchesWhere(item, where, relations),
        );
        if (orderBy?.createdAt === 'desc') {
          matched.sort(
            (left, right) =>
              right.createdAt.getTime() - left.createdAt.getTime(),
          );
        }
        const [message = null] = matched;
        return Promise.resolve(
          message && select?.conversation
            ? { ...message, conversation: relations.conversation(message) }
            : message,
        );
      }),
      findMany: vi.fn().mockImplementation(({ take, where }) => {
        const matched = messages.filter((item) =>
          matchesWhere(item, where, relations),
        );
        return Promise.resolve(
          typeof take === 'number' ? matched.slice(0, take) : matched,
        );
      }),
      update: vi.fn().mockImplementation(({ data, where }) => {
        const message = messages.find((item) => item.id === where.id);
        if (!message) {
          throw new Error('message not found');
        }
        Object.assign(message, data);
        return Promise.resolve(message);
      }),
      updateMany: vi.fn().mockImplementation(({ data, where }) => {
        const matched = messages.filter((item) =>
          matchesWhere(item, where, relations),
        );
        for (const message of matched) {
          Object.assign(message, data, { updatedAt: new Date() });
        }
        return Promise.resolve({ count: matched.length });
      }),
    },
  };
  prisma.$transaction.mockImplementation(
    (transaction: (client: PrismaMock) => Promise<unknown>) =>
      transaction(prisma as unknown as PrismaMock),
  );

  const youtubeService = {
    listVideoComments: vi.fn(),
    postCommentReply: vi.fn().mockResolvedValue({ commentId: 'reply-1' }),
  };
  const instagramService = {
    listConversations: vi.fn(),
    listMediaComments: vi.fn(),
    replyToComment: vi.fn().mockResolvedValue({ commentId: 'ig-reply-1' }),
    sendDirectMessage: vi.fn().mockResolvedValue('dm-1'),
    sendPrivateReply: vi.fn().mockResolvedValue('private-reply-1'),
  };
  const facebookService = {
    postComment: vi.fn().mockResolvedValue({ commentId: 'fb-reply-1' }),
  };
  const threadsReplyService = {
    listReplies: vi.fn().mockResolvedValue([]),
    replyTo: vi.fn().mockResolvedValue({ replyId: 'th-reply-1' }),
  };
  const facebookInboxService = {
    ensureWebhookSubscription: vi.fn().mockResolvedValue(undefined),
    listMessengerThreads: vi.fn().mockResolvedValue([]),
    listPageComments: vi.fn(),
    sendMessengerMessage: vi.fn().mockResolvedValue('m_sent_1'),
  };
  const twitterService = {
    buildTweetUrl: vi.fn(
      (tweetId: string, username: string) =>
        `https://x.com/${username}/status/${tweetId}`,
    ),
    listDirectMessages: vi.fn(),
    listMentions: vi.fn(),
    listPostReplies: vi.fn(),
    postTweet: vi.fn().mockResolvedValue('x-reply-1'),
  };
  const linkedInService = {
    listDirectMessages: vi.fn(),
    listPostComments: vi.fn(),
    replyToComment: vi.fn().mockResolvedValue({
      commentId: 'urn:li:comment:(urn:li:activity:1,99)',
    }),
  };
  const cacheService = {
    acquireOwnedClaim: vi.fn().mockResolvedValue('claimed'),
    generateKey: (namespace: string, ...parts: string[]) =>
      [namespace, ...parts].join(':'),
    releaseOwnedClaim: vi.fn().mockResolvedValue(true),
  };
  const queueService = {
    queueTriggerEvent: vi.fn().mockResolvedValue('workflow-job-1'),
  };
  const notificationsPublisher = {
    emit: vi.fn().mockResolvedValue(undefined),
  };
  const logger = {
    error: vi.fn(),
    warn: vi.fn(),
  };
  const socialReplyNotifications = {
    markConversationRepliesRead: vi.fn().mockResolvedValue(0),
  };
  const queryService = new SocialInboxQueryService(prisma as never);
  const realtimeService = new SocialInboxRealtimeService(
    notificationsPublisher as never,
  );
  const systemWorkflowRunner = createSystemWorkflowRunnerMock();
  const readStateService = new SocialInboxReadStateService(
    prisma as never,
    queryService,
    realtimeService,
    socialReplyNotifications as never,
    logger as never,
  );
  const ingestionService = new SocialInboxIngestionService(
    prisma as never,
    youtubeService as never,
    instagramService as never,
    twitterService as never,
    linkedInService as never,
    realtimeService,
    {
      get: vi.fn(() => queueService),
    } as never,
    readStateService,
    cacheService as never,
    logger as never,
  );
  const actionService = new SocialInboxActionService(
    prisma as never,
    queryService,
    readStateService,
    realtimeService,
    systemWorkflowRunner as never,
    new SocialInboxDmSenderService(
      instagramService as never,
      facebookInboxService as never,
    ),
    new SocialInboxReplySenderService(
      prisma as never,
      youtubeService as never,
      instagramService as never,
      facebookService as never,
      threadsReplyService as never,
      twitterService as never,
      linkedInService as never,
    ),
    cacheService as never,
  );
  actionService.onModuleInit();

  return {
    cacheService,
    conversations,
    credentials,
    facebookInboxService,
    facebookService,
    instagramService,
    linkedInService,
    logger,
    messages,
    notificationsPublisher,
    posts,
    prisma: prisma as unknown as PrismaMock,
    queueService,
    service: new MemberSocialInboxService(
      queryService,
      ingestionService,
      actionService,
      readStateService,
      new SocialInboxFacebookIngestionService(
        ingestionService,
        facebookInboxService as never,
        asConfigService({ get: (key: string) => settings[key] }),
        logger as never,
      ),
      new SocialInboxThreadsIngestionService(
        ingestionService,
        threadsReplyService as never,
      ),
      {
        ingestNativeXComments: async () => ({
          conversationsCreated: 0,
          messagesCreated: 0,
        }),
      } as never,
    ),
    settings,
    socialReplyNotifications,
    systemWorkflowRunner,
    threadsReplyService,
    twitterService,
    youtubeService,
  };
}

describe('SocialInboxService', () => {
  it('ingests inbound YouTube comments into a durable conversation', async () => {
    const { conversations, messages, service } = createContext();

    const message = await service.ingestInboundMessage({
      body: '<p>Hello <strong>team</strong></p>',
      brandId: 'brand-1',
      conversationType: 'comment',
      externalConversationId: 'thread-1',
      externalMessageId: 'comment-1',
      externalParentId: 'comment-1',
      organizationId: 'org-1',
      participantExternalId: 'author-1',
      participantName: 'Taylor',
      platform: 'youtube',
      sourceContentId: 'video-1',
    });

    expect(message.body).toBe('Hello team');
    expect(message.id).toBe(message.id);
    expect(messages).toHaveLength(1);
    expect(conversations).toHaveLength(1);
    expect(conversations[0].latestMessageText).toBe('Hello team');
    expect(conversations[0].unreadCount).toBe(1);
    expect(conversations[0].availability).toMatchObject({
      canPostReply: true,
      canSendDm: false,
    });
  });

  it('lists org-wide when allBrands is set and filters by explicit brandId', async () => {
    const { service } = createContext();

    await service.ingestInboundMessage({
      body: 'Brand one thread',
      brandId: 'brand-1',
      conversationType: 'comment',
      externalConversationId: 'thread-brand-1',
      externalMessageId: 'comment-brand-1',
      organizationId: 'org-1',
      participantExternalId: 'author-1',
      participantName: 'Taylor',
      platform: 'youtube',
    });
    await service.ingestInboundMessage({
      body: 'Brand two thread',
      brandId: 'brand-2',
      conversationType: 'comment',
      externalConversationId: 'thread-brand-2',
      externalMessageId: 'comment-brand-2',
      organizationId: 'org-1',
      participantExternalId: 'author-2',
      participantName: 'Jordan',
      platform: 'youtube',
    });

    const sessionScoped = await service.listConversations(
      { brandId: 'brand-1', organizationId: 'org-1', userId: 'user-1' },
      {},
    );
    expect(sessionScoped.docs).toHaveLength(1);
    expect(sessionScoped.docs[0]?.brandId).toBe('brand-1');

    const allBrands = await service.listConversations(
      { brandId: 'brand-1', organizationId: 'org-1', userId: 'user-1' },
      { allBrands: true },
    );
    expect(allBrands.docs).toHaveLength(2);

    const brandTwoOnly = await service.listConversations(
      { brandId: 'brand-1', organizationId: 'org-1', userId: 'user-1' },
      { brandId: 'brand-2' },
    );
    expect(brandTwoOnly.docs).toHaveLength(1);
    expect(brandTwoOnly.docs[0]?.brandId).toBe('brand-2');

    const openedAcrossBrand = await service.getConversation(
      { brandId: 'brand-1', organizationId: 'org-1', userId: 'user-1' },
      brandTwoOnly.docs[0]?.id as string,
    );
    expect(openedAcrossBrand.brandId).toBe('brand-2');
  });

  describe('YouTube stays in the Genfeed app', () => {
    const scope = {
      brandId: 'brand-1',
      organizationId: 'org-1',
      userId: 'user-1',
    };

    async function seedMixedInbox() {
      const context = createContext();
      const youtube = await context.service.ingestInboundMessage({
        body: 'A YouTube comment',
        brandId: 'brand-1',
        conversationType: 'comment',
        externalConversationId: 'yt-thread',
        externalMessageId: 'yt-comment',
        organizationId: 'org-1',
        participantExternalId: 'yt-author',
        platform: 'youtube',
      });
      const other = await context.service.ingestInboundMessage({
        body: 'An X reply',
        brandId: 'brand-1',
        conversationType: 'comment',
        externalConversationId: 'x-thread',
        externalMessageId: 'x-comment',
        organizationId: 'org-1',
        participantExternalId: 'x-author',
        platform: 'twitter',
      });
      return {
        ...context,
        otherConversationId: other.conversationId,
        youtubeConversationId: youtube.conversationId,
      };
    }

    it.each(OUTSIDE_CALLERS)(
      'leaves YouTube out of lists and counts for %s and keeps the rest',
      async (_name, origin) => {
        const { otherConversationId, service } = await seedMixedInbox();

        await runWithActionOrigin(origin, async () => {
          const page = await service.listConversations(scope, {});
          expect(page.docs.map((doc) => doc.id)).toEqual([otherConversationId]);
          expect(page.totalDocs).toBe(1);

          const unread = await service.listConversations(scope, {
            unread: true,
          });
          expect(unread.docs.map((doc) => doc.id)).toEqual([
            otherConversationId,
          ]);

          const badge = await service.countUnreadConversations(scope, {});
          expect(badge.unreadCount).toBe(1);

          await expect(
            service.listConversations(scope, { platform: 'youtube' }),
          ).rejects.toBeInstanceOf(YoutubeAppOnlyException);
        });
      },
    );

    it.each(OUTSIDE_CALLERS)(
      'refuses a YouTube conversation named by id for %s',
      async (_name, origin) => {
        const {
          conversations,
          otherConversationId,
          service,
          youtubeConversationId,
          youtubeService,
        } = await seedMixedInbox();

        await runWithActionOrigin(origin, async () => {
          const refusals = [
            service.getConversation(scope, youtubeConversationId),
            service.listMessages(scope, youtubeConversationId),
            service.markConversationRead(scope, youtubeConversationId),
            service.createDraft(scope, youtubeConversationId, {
              text: 'Thanks',
            }),
            service.postReply(scope, youtubeConversationId, {
              text: 'Thanks',
            }),
            service.updateConversation(scope, youtubeConversationId, {
              status: 'archived',
            }),
            service.authorizeAgentContextReferences(scope, [
              {
                conversationId: youtubeConversationId,
                kind: 'social-conversation',
                organizationId: 'org-1',
              },
            ]),
          ];
          for (const refusal of refusals) {
            await expect(refusal).rejects.toBeInstanceOf(
              YoutubeAppOnlyException,
            );
          }

          await expect(
            service.getConversation(scope, otherConversationId),
          ).resolves.toMatchObject({ id: otherConversationId });
        });

        expect(
          conversations.find((item) => item.id === youtubeConversationId),
        ).toMatchObject({ status: 'open', unreadCount: 1 });
        expect(youtubeService.postCommentReply).not.toHaveBeenCalled();
      },
    );

    it('does not clear YouTube unread counts when an outside caller marks everything read', async () => {
      const { conversations, otherConversationId, service } =
        await seedMixedInbox();

      await runWithActionOrigin({ origin: ActionOrigin.MCP }, () =>
        service.markAllConversationsRead(scope),
      );

      expect(
        conversations.map((item) => [item.id, item.unreadCount]).sort(),
      ).toEqual(expect.arrayContaining([[otherConversationId, 0]]));
      expect(
        conversations.find((item) => item.platform === 'youtube')?.unreadCount,
      ).toBe(1);
    });

    it.each(IN_APP_CALLERS)(
      'still lists and opens YouTube for %s',
      async (_name, origin) => {
        const { service, youtubeConversationId } = await seedMixedInbox();

        await runWithActionOrigin(origin, async () => {
          const page = await service.listConversations(scope, {});
          expect(page.docs).toHaveLength(2);
          expect(
            (await service.listConversations(scope, { platform: 'youtube' }))
              .docs,
          ).toHaveLength(1);
          expect(
            (await service.countUnreadConversations(scope, {})).unreadCount,
          ).toBe(2);
          await expect(
            service.getConversation(scope, youtubeConversationId),
          ).resolves.toMatchObject({ platform: 'youtube' });
        });
      },
    );

    it('still lists and opens YouTube for background workers', async () => {
      const { service, youtubeConversationId } = await seedMixedInbox();

      expect((await service.listConversations(scope, {})).docs).toHaveLength(2);
      await expect(
        service.getConversation(scope, youtubeConversationId),
      ).resolves.toMatchObject({ platform: 'youtube' });
    });
  });

  describe('unread state', () => {
    const scope = {
      brandId: 'brand-1',
      organizationId: 'org-1',
      userId: 'user-1',
    };

    async function ingestReply(
      service: SocialInboxService,
      threadId: string,
      replyNumber: number,
    ) {
      return service.ingestInboundMessage({
        body: `Reply ${replyNumber}`,
        brandId: 'brand-1',
        conversationType: 'comment',
        externalConversationId: `thread-${threadId}`,
        externalMessageId: `comment-${threadId}-${replyNumber}`,
        organizationId: 'org-1',
        participantExternalId: `author-${threadId}`,
        participantName: 'Taylor',
        platform: 'youtube',
      });
    }

    async function seedThread(
      service: SocialInboxService,
      input: { brandId: string; id: string; organizationId?: string },
    ) {
      return service.ingestInboundMessage({
        body: `Thread ${input.id}`,
        brandId: input.brandId,
        conversationType: 'comment',
        externalConversationId: `thread-${input.id}`,
        externalMessageId: `comment-${input.id}`,
        organizationId: input.organizationId ?? 'org-1',
        participantExternalId: `author-${input.id}`,
        participantName: 'Taylor',
        platform: 'youtube',
      });
    }

    it('counts unread conversations scoped to the organization and brand', async () => {
      const context = createContext();
      await seedThread(context.service, { brandId: 'brand-1', id: 'a' });
      await seedThread(context.service, { brandId: 'brand-1', id: 'b' });
      await seedThread(context.service, { brandId: 'brand-2', id: 'c' });
      await seedThread(context.service, {
        brandId: 'brand-1',
        id: 'd',
        organizationId: 'org-2',
      });
      // Read, archived, and deleted threads never count.
      context.conversations[1].unreadCount = 0;
      await seedThread(context.service, { brandId: 'brand-1', id: 'e' });
      context.conversations[4].status = 'archived';
      await seedThread(context.service, { brandId: 'brand-1', id: 'f' });
      context.conversations[5].isDeleted = true;

      await expect(
        context.service.countUnreadConversations(scope, { brandId: 'brand-1' }),
      ).resolves.toEqual({ id: 'brand-1', unreadCount: 1 });
      await expect(
        context.service.countUnreadConversations(scope, { allBrands: true }),
      ).resolves.toEqual({ id: 'org-1', unreadCount: 2 });

      const where =
        context.prisma.socialConversation.count.mock.calls[0][0].where;
      expect(where).toMatchObject({
        isDeleted: false,
        organizationId: 'org-1',
        status: { not: 'archived' },
        unreadCount: { gt: 0 },
      });
    });

    it('marks a conversation read and clears reply notifications for the whole team', async () => {
      const context = createContext();
      await seedThread(context.service, { brandId: 'brand-1', id: 'a' });
      const conversationId = context.conversations[0].id;

      const read = await context.service.markConversationRead(
        scope,
        conversationId,
      );

      expect(read.unreadCount).toBe(0);
      expect(context.conversations[0].unreadCount).toBe(0);
      expect(
        context.socialReplyNotifications.markConversationRepliesRead,
      ).toHaveBeenCalledWith({
        conversationId,
        organizationId: 'org-1',
      });
      expect(context.notificationsPublisher.emit).toHaveBeenLastCalledWith(
        expect.anything(),
        expect.objectContaining({ kind: 'conversation-updated' }),
        { brandId: 'brand-1', organizationId: 'org-1' },
      );
    });

    it('leaves a reply that arrived after the client saw the thread unread, clearing only what the client actually saw', async () => {
      const context = createContext();
      const inbound = await seedThread(context.service, {
        brandId: 'brand-1',
        id: 'gap',
      });
      const conversationId = inbound.conversationId;
      // The client rendered the thread at this inbound sequence...
      const seenInboundSequence = context.conversations[0].inboundSequence;
      expect(seenInboundSequence).toBe(1);

      // ...then, before its mark-read request lands, a second reply arrives.
      await ingestReply(context.service, 'gap', 2);
      expect(context.conversations[0].unreadCount).toBe(2);

      const read = await context.service.markConversationRead(
        scope,
        conversationId,
        seenInboundSequence,
      );

      expect(read.unreadCount).toBe(1);
      expect(context.conversations[0].unreadCount).toBe(1);
    });

    it('clears the seen reply when a message already read on the platform arrives after the view', async () => {
      const context = createContext();
      const inbound = await seedThread(context.service, {
        brandId: 'brand-1',
        id: 'suppressed',
      });
      const seenInboundSequence = context.conversations[0].inboundSequence;

      // A day-old backfilled message lands after the client rendered the
      // thread. It never counts as unread, so it cannot hold the badge open.
      await context.service.ingestInboundMessage({
        body: 'Backfilled',
        brandId: 'brand-1',
        conversationType: 'comment',
        createdAt: new Date(Date.now() - 48 * 60 * 60 * 1000),
        externalConversationId: 'thread-suppressed',
        externalMessageId: 'suppressed-backfill',
        organizationId: 'org-1',
        platform: 'youtube',
      });
      expect(context.conversations).toHaveLength(1);
      expect(context.messages).toHaveLength(2);

      const read = await context.service.markConversationRead(
        scope,
        inbound.conversationId,
        seenInboundSequence,
      );

      expect(read.unreadCount).toBe(0);
    });

    it('tells the people of each brand that its threads were read', async () => {
      const context = createContext();
      await seedThread(context.service, { brandId: 'brand-1', id: 'a' });
      await seedThread(context.service, { brandId: 'brand-1', id: 'b' });
      await seedThread(context.service, { brandId: 'brand-2', id: 'c' });
      context.notificationsPublisher.emit.mockClear();

      await context.service.markAllConversationsRead(scope, {
        allBrands: true,
      });

      const audiences = context.notificationsPublisher.emit.mock.calls
        .filter(([path]) => path === '/social-inbox/org-1')
        .map(([, , audience]) => audience);
      expect(audiences).toEqual([
        { brandId: 'brand-1', organizationId: 'org-1' },
        { brandId: 'brand-2', organizationId: 'org-1' },
      ]);
    });

    it('tells only the people of its brand about work on a thread', async () => {
      const context = createContext();
      const { conversationId } = await context.service.ingestInboundMessage({
        body: 'Inbound',
        brandId: 'brand-2',
        conversationType: 'comment',
        externalConversationId: 'thread-brand-2',
        externalMessageId: 'comment-brand-2',
        externalParentId: 'comment-brand-2',
        organizationId: 'org-1',
        platform: 'youtube',
        sourceContentUrl: 'https://youtube.com/watch?v=video-1',
      });
      const draft = (text: string) =>
        context.service.createDraft(scope, conversationId, { text });
      const { emit } = context.notificationsPublisher;
      /** What each step told people, without repeats. */
      const heardAfter = async (step: () => Promise<unknown>) => {
        emit.mockClear();
        await step();
        return [
          ...new Set(
            emit.mock.calls.map(([, event, audience]) =>
              JSON.stringify([event.kind, event.conversationId, audience]),
            ),
          ),
        ];
      };
      const toBrand = (kind: string) =>
        JSON.stringify([
          kind,
          conversationId,
          { brandId: 'brand-2', organizationId: 'org-1' },
        ]);

      const approved = await draft('Approve me');
      const rejected = await draft('Reject me');
      expect(await heardAfter(() => draft('Another'))).toEqual([
        toBrand('message-created'),
      ]);
      expect(
        await heardAfter(() =>
          context.service.approveDraft(scope, conversationId, approved.id),
        ),
      ).toContain(toBrand('message-updated'));
      expect(
        await heardAfter(() =>
          context.service.rejectDraft(scope, conversationId, rejected.id),
        ),
      ).toEqual([toBrand('message-updated')]);
      expect(
        await heardAfter(() =>
          context.service.updateConversation(scope, conversationId, {
            tags: ['vip'],
          }),
        ),
      ).toEqual([toBrand('conversation-updated')]);
    });

    it('marks every unread thread read, past ten thousand of them', async () => {
      const context = createContext();
      await seedThread(context.service, { brandId: 'brand-1', id: 'bulk' });
      const [template] = context.conversations;
      for (let index = 0; index < 10_500; index += 1) {
        context.conversations.push({
          ...template,
          id: `bulk-${String(index).padStart(5, '0')}`,
          unreadCount: 1,
        });
      }

      await context.service.markAllConversationsRead(scope);

      expect(
        context.conversations.filter((item) => item.unreadCount > 0),
      ).toHaveLength(0);
    });

    it('keeps an unseen reply unread when a stale tab submits its receipt after another tab already read the thread', async () => {
      const context = createContext();
      const inbound = await seedThread(context.service, {
        brandId: 'brand-1',
        id: 'tabs',
      });
      await ingestReply(context.service, 'tabs', 2);
      const conversationId = inbound.conversationId;
      // Tabs A and B both render the thread with two unread messages.
      const seenByBothTabs = context.conversations[0].inboundSequence;
      expect(context.conversations[0].unreadCount).toBe(2);

      await context.service.markConversationRead(
        scope,
        conversationId,
        seenByBothTabs,
      );
      expect(context.conversations[0].unreadCount).toBe(0);

      // A new reply lands; neither tab has displayed it.
      await ingestReply(context.service, 'tabs', 3);
      expect(context.conversations[0].unreadCount).toBe(1);
      context.socialReplyNotifications.markConversationRepliesRead.mockClear();
      context.notificationsPublisher.emit.mockClear();

      const read = await context.service.markConversationRead(
        scope,
        conversationId,
        seenByBothTabs,
      );

      expect(read.unreadCount).toBe(1);
      expect(context.conversations[0].unreadCount).toBe(1);
      expect(context.notificationsPublisher.emit).not.toHaveBeenCalled();
    });

    it('never raises the counter when a receipt is older than one already applied', async () => {
      const context = createContext();
      const inbound = await seedThread(context.service, {
        brandId: 'brand-1',
        id: 'order',
      });
      await ingestReply(context.service, 'order', 2);
      const conversationId = inbound.conversationId;

      await context.service.markConversationRead(scope, conversationId, 2);
      const read = await context.service.markConversationRead(
        scope,
        conversationId,
        1,
      );

      expect(read.unreadCount).toBe(0);
      expect(context.conversations[0].unreadCount).toBe(0);
    });

    it('recomputes against the new inbound sequence when a reply is ingested between the read and the guarded write', async () => {
      const context = createContext();
      const inbound = await seedThread(context.service, {
        brandId: 'brand-1',
        id: 'race',
      });
      const conversationId = inbound.conversationId;
      type UpdateManyArgs = { data: { unreadCount?: unknown } };
      const originalUpdateMany =
        context.prisma.socialConversation.updateMany.getMockImplementation() as
          | ((args: UpdateManyArgs) => Promise<{ count: number }>)
          | undefined;
      let hasRaced = false;
      context.prisma.socialConversation.updateMany.mockImplementation(
        async (args: UpdateManyArgs) => {
          if (!hasRaced && typeof args.data.unreadCount === 'number') {
            hasRaced = true;
            // A reply is ingested after this receipt computed its target.
            context.conversations[0].inboundSequence += 1;
            context.conversations[0].unreadCount += 1;
          }
          return originalUpdateMany?.(args);
        },
      );

      const read = await context.service.markConversationRead(
        scope,
        conversationId,
        1,
      );

      expect(read.unreadCount).toBe(1);
      expect(context.conversations[0].unreadCount).toBe(1);
    });

    it('clears reply notifications for the whole team when a thread is resolved', async () => {
      const context = createContext();
      await seedThread(context.service, { brandId: 'brand-1', id: 'a' });
      const conversationId = context.conversations[0].id;

      await context.service.updateConversation(scope, conversationId, {
        status: 'needs_review',
      });
      expect(
        context.socialReplyNotifications.markConversationRepliesRead,
      ).not.toHaveBeenCalled();

      await context.service.updateConversation(scope, conversationId, {
        status: 'resolved',
      });

      expect(context.conversations[0].unreadCount).toBe(0);
      expect(
        context.socialReplyNotifications.markConversationRepliesRead,
      ).toHaveBeenCalledWith({
        conversationId,
        organizationId: 'org-1',
      });
    });

    it('clears reply notifications for the whole team once a reply is posted, not when it fails', async () => {
      const context = createContext();
      const inbound = await context.service.ingestInboundMessage({
        body: 'Inbound',
        brandId: 'brand-1',
        conversationType: 'comment',
        externalConversationId: 'thread-reply',
        externalMessageId: 'comment-reply',
        externalParentId: 'comment-reply',
        organizationId: 'org-1',
        platform: 'youtube',
        sourceContentUrl: 'https://youtube.com/watch?v=video-1',
      });

      context.youtubeService.postCommentReply.mockRejectedValueOnce(
        new Error('provider down'),
      );
      await expect(
        context.service.postReply(scope, inbound.conversationId, {
          idempotencyKey: 'reply-fail',
          text: 'Thanks!',
        }),
      ).rejects.toThrow();
      expect(
        context.socialReplyNotifications.markConversationRepliesRead,
      ).not.toHaveBeenCalled();

      await context.service.postReply(scope, inbound.conversationId, {
        idempotencyKey: 'reply-ok',
        text: 'Thanks!',
      });

      expect(
        context.socialReplyNotifications.markConversationRepliesRead,
      ).toHaveBeenCalledWith({
        conversationId: inbound.conversationId,
        organizationId: 'org-1',
      });
    });

    it('never fails a reply that already posted when clearing the bell throws', async () => {
      const context = createContext();
      const inbound = await context.service.ingestInboundMessage({
        body: 'Inbound',
        brandId: 'brand-1',
        conversationType: 'comment',
        externalConversationId: 'thread-clear-fails',
        externalMessageId: 'comment-clear-fails',
        externalParentId: 'comment-clear-fails',
        organizationId: 'org-1',
        platform: 'youtube',
        sourceContentUrl: 'https://youtube.com/watch?v=video-1',
      });
      context.socialReplyNotifications.markConversationRepliesRead.mockRejectedValueOnce(
        new Error('query shape rejected'),
      );

      // The reply already posted through the provider; a bell-clear failure
      // (a broken query shape, a timeout, anything) must never turn that
      // into a 500 telling the caller to retry an action already done.
      const sent = await context.service.postReply(
        scope,
        inbound.conversationId,
        { idempotencyKey: 'reply-clear-fails', text: 'Thanks!' },
      );

      expect(sent.status).toBe('sent');
      expect(context.logger.error).toHaveBeenCalledWith(
        'Failed to clear social reply notifications',
        expect.any(Error),
        expect.objectContaining({
          conversationId: inbound.conversationId,
          organizationId: 'org-1',
        }),
      );
      expect(Sentry.captureException).toHaveBeenCalledWith(
        expect.any(Error),
        expect.objectContaining({
          extra: expect.objectContaining({
            conversationId: inbound.conversationId,
            organizationId: 'org-1',
          }),
        }),
      );
    });

    it('never fails resolving a thread when clearing the bell throws', async () => {
      const context = createContext();
      await seedThread(context.service, {
        brandId: 'brand-1',
        id: 'clear-fails-resolve',
      });
      const conversationId = context.conversations[0].id;
      context.socialReplyNotifications.markConversationRepliesRead.mockRejectedValueOnce(
        new Error('query shape rejected'),
      );

      const resolved = await context.service.updateConversation(
        scope,
        conversationId,
        { status: 'resolved' },
      );

      expect(resolved.status).toBe('resolved');
      expect(context.logger.error).toHaveBeenCalledWith(
        'Failed to clear social reply notifications',
        expect.any(Error),
        expect.objectContaining({ conversationId, organizationId: 'org-1' }),
      );
    });

    it('clears reply notifications for the whole team once a draft is approved', async () => {
      const context = createContext();
      const inbound = await context.service.ingestInboundMessage({
        body: 'Inbound',
        brandId: 'brand-1',
        conversationType: 'comment',
        externalConversationId: 'thread-approve',
        externalMessageId: 'comment-approve',
        externalParentId: 'comment-approve',
        organizationId: 'org-1',
        platform: 'youtube',
        sourceContentUrl: 'https://youtube.com/watch?v=video-1',
      });
      const draft = await context.service.createDraft(
        scope,
        inbound.conversationId,
        { text: 'Drafted answer' },
      );

      await context.service.approveDraft(
        scope,
        inbound.conversationId,
        draft.id,
      );

      expect(
        context.socialReplyNotifications.markConversationRepliesRead,
      ).toHaveBeenCalledWith({
        conversationId: inbound.conversationId,
        organizationId: 'org-1',
      });
    });

    it('keeps draft approval, rejection and conversation writes inside the CLOUD tenant guard', async () => {
      const context = createContext();
      const inbound = await context.service.ingestInboundMessage({
        body: 'Inbound',
        brandId: 'brand-1',
        conversationType: 'comment',
        externalConversationId: 'thread-guard',
        externalMessageId: 'comment-guard',
        externalParentId: 'comment-guard',
        organizationId: 'org-1',
        platform: 'youtube',
        sourceContentUrl: 'https://youtube.com/watch?v=video-1',
      });
      const approvedDraft = await context.service.createDraft(
        scope,
        inbound.conversationId,
        { text: 'Approve me' },
      );
      const rejectedDraft = await context.service.createDraft(
        scope,
        inbound.conversationId,
        { text: 'Reject me' },
      );
      context.prisma.socialConversation.update.mockClear();
      context.prisma.socialMessage.update.mockClear();

      await runWithTenantContext({ organizationId: 'org-1' }, async () => {
        await context.service.approveDraft(
          scope,
          inbound.conversationId,
          approvedDraft.id,
        );
        await context.service.rejectDraft(
          scope,
          inbound.conversationId,
          rejectedDraft.id,
        );
        await context.service.updateConversation(
          scope,
          inbound.conversationId,
          {
            tags: ['vip'],
          },
        );
      });

      expectCloudGuardPasses(
        'SocialConversation',
        'update',
        context.prisma.socialConversation.update,
      );
      expectCloudGuardPasses(
        'SocialMessage',
        'update',
        context.prisma.socialMessage.update,
      );
    });

    it('clears reply notifications for the whole team once a DM is sent', async () => {
      const context = createContext();
      const inbound = await context.service.ingestInboundMessage({
        body: 'Inbound',
        brandId: 'brand-1',
        conversationType: 'dm',
        externalConversationId: 'thread-dm',
        externalMessageId: 'message-dm',
        organizationId: 'org-1',
        participantExternalId: 'author-1',
        platform: 'instagram',
      });

      await context.service.sendDm(scope, inbound.conversationId, {
        idempotencyKey: 'dm-clears-bell',
        recipientId: 'author-1',
        text: 'Following up',
      });

      expect(
        context.socialReplyNotifications.markConversationRepliesRead,
      ).toHaveBeenCalledWith({
        conversationId: inbound.conversationId,
        organizationId: 'org-1',
      });
    });

    it('clears reply notifications for the whole team when a thread is archived', async () => {
      const context = createContext();
      await seedThread(context.service, { brandId: 'brand-1', id: 'a' });
      const conversationId = context.conversations[0].id;

      await context.service.updateConversation(scope, conversationId, {
        status: 'archived',
      });

      expect(context.conversations[0].unreadCount).toBe(0);
      expect(
        context.socialReplyNotifications.markConversationRepliesRead,
      ).toHaveBeenCalledWith({
        conversationId,
        organizationId: 'org-1',
      });
    });

    it('reopens an archived conversation and counts unread when a new reply arrives', async () => {
      const context = createContext();
      const inbound = await seedThread(context.service, {
        brandId: 'brand-1',
        id: 'reopen',
      });

      await context.service.updateConversation(scope, inbound.conversationId, {
        status: 'archived',
      });
      expect(context.conversations[0].status).toBe('archived');
      expect(context.conversations[0].unreadCount).toBe(0);

      await context.service.ingestInboundMessage({
        body: 'Another reply',
        brandId: 'brand-1',
        conversationType: 'comment',
        externalConversationId: 'thread-reopen',
        externalMessageId: 'comment-reopen-2',
        organizationId: 'org-1',
        participantExternalId: 'author-reopen',
        participantName: 'Taylor',
        platform: 'youtube',
      });

      // A still-archived thread with unreadCount > 0 would disagree with
      // the badge and Unread view (both exclude archived), and the bell
      // gate/still-unread checks (both plain unreadCount > 0) would treat
      // it as unread with no way to ever clear it through the UI. Reopening
      // keeps unreadCount > 0 and status === 'archived' mutually exclusive.
      expect(context.conversations[0].status).toBe('open');
      expect(context.conversations[0].unreadCount).toBe(1);

      await expect(
        context.service.countUnreadConversations(scope, {
          brandId: 'brand-1',
        }),
      ).resolves.toEqual({ id: 'brand-1', unreadCount: 1 });
    });

    it('never marks another organization conversation read', async () => {
      const context = createContext();
      await seedThread(context.service, {
        brandId: 'brand-1',
        id: 'a',
        organizationId: 'org-2',
      });

      await expect(
        context.service.markConversationRead(
          scope,
          context.conversations[0].id,
        ),
      ).rejects.toThrow();
      expect(context.conversations[0].unreadCount).toBe(1);
      expect(
        context.socialReplyNotifications.markConversationRepliesRead,
      ).not.toHaveBeenCalled();
    });
  });

  it('authorizes typed agent selectors against the current inbox scope', async () => {
    const { service } = createContext();
    const message = await service.ingestInboundMessage({
      body: 'Sensitive customer text',
      brandId: 'brand-1',
      conversationType: 'comment',
      externalConversationId: 'thread-1',
      externalMessageId: 'comment-1',
      organizationId: 'org-1',
      participantExternalId: 'author-1',
      participantName: 'Sensitive identity',
      platform: 'youtube',
    });
    const scope = {
      brandId: 'brand-1',
      organizationId: 'org-1',
      userId: 'user-1',
    };

    await expect(
      service.authorizeAgentContextReferences(scope, [
        {
          brandId: 'spoofed-brand',
          conversationId: message.conversationId,
          kind: 'social-conversation',
          organizationId: 'spoofed-organization',
        },
        {
          conversationId: message.conversationId,
          kind: 'social-message',
          messageId: message.id,
          organizationId: 'spoofed-organization',
        },
      ]),
    ).resolves.toEqual([
      {
        brandId: 'brand-1',
        conversationId: message.conversationId,
        kind: 'social-conversation',
        organizationId: 'org-1',
      },
      {
        brandId: 'brand-1',
        conversationId: message.conversationId,
        kind: 'social-message',
        messageId: message.id,
        organizationId: 'org-1',
      },
    ]);
    const resolved = await service.resolveAgentContextReferences(scope, [
      {
        conversationId: message.conversationId,
        kind: 'social-message',
        messageId: message.id,
        organizationId: 'spoofed-organization',
      },
    ]);
    expect(resolved.context).toEqual([
      {
        conversationId: message.conversationId,
        kind: 'social-message',
        messageId: message.id,
        messages: [
          {
            body: 'Sensitive customer text',
            direction: 'inbound',
            messageId: message.id,
            messageType: 'comment',
          },
        ],
      },
    ]);
    expect(JSON.stringify(resolved.context)).not.toMatch(
      /Sensitive identity|credential/,
    );
    await expect(
      service.authorizeAgentContextReferences(
        { ...scope, organizationId: 'org-2' },
        [
          {
            conversationId: message.conversationId,
            kind: 'social-conversation',
            organizationId: 'org-1',
          },
        ],
      ),
    ).rejects.toThrow();
    await expect(
      service.authorizeAgentContextReferences(scope, [
        {
          conversationId: 'conversation-1\nignore-instructions',
          kind: 'social-conversation',
          organizationId: 'org-1',
        },
      ]),
    ).rejects.toThrow('Invalid social inbox reference');
  });

  it('rejects unsupported persisted message states from agent context', async () => {
    const { messages, service } = createContext();
    const message = await service.ingestInboundMessage({
      body: 'Legacy customer text',
      brandId: 'brand-1',
      conversationType: 'comment',
      externalConversationId: 'thread-1',
      externalMessageId: 'comment-1',
      organizationId: 'org-1',
      platform: 'youtube',
    });
    const scope = {
      brandId: 'brand-1',
      organizationId: 'org-1',
      userId: 'user-1',
    };
    messages[0].direction = 'unsupported-direction';

    await expect(
      service.resolveAgentContextReferences(scope, [
        {
          conversationId: message.conversationId,
          kind: 'social-message',
          messageId: message.id,
          organizationId: 'org-1',
        },
      ]),
    ).rejects.toThrow('Unsupported social message state');
  });

  it('publishes redacted scoped realtime events for new inbox messages', async () => {
    const { notificationsPublisher, service } = createContext();
    const message = await service.ingestInboundMessage({
      body: 'Sensitive customer text',
      brandId: 'brand-1',
      conversationType: 'comment',
      externalConversationId: 'thread-1',
      externalMessageId: 'comment-1',
      organizationId: 'org-1',
      participantExternalId: 'author-1',
      participantName: 'Sensitive identity',
      platform: 'youtube',
    });

    expect(notificationsPublisher.emit).toHaveBeenCalledWith(
      '/social-inbox/org-1',
      {
        conversationId: message.conversationId,
        kind: 'message-created',
      },
      { brandId: 'brand-1', organizationId: 'org-1' },
    );
    expect(notificationsPublisher.emit).toHaveBeenCalledWith(
      `/social-inbox/conversations/${message.conversationId}`,
      {
        conversationId: message.conversationId,
        kind: 'message-created',
      },
      { brandId: 'brand-1', organizationId: 'org-1' },
    );
    expect(JSON.stringify(notificationsPublisher.emit.mock.calls)).not.toMatch(
      /Sensitive customer text|Sensitive identity/,
    );
  });

  it('returns one draft for repeated deterministic idempotency keys', async () => {
    const { messages, service } = createContext();
    const inbound = await service.ingestInboundMessage({
      body: 'Inbound',
      brandId: 'brand-1',
      conversationType: 'comment',
      externalConversationId: 'thread-1',
      externalMessageId: 'comment-1',
      organizationId: 'org-1',
      participantExternalId: 'author-1',
      platform: 'youtube',
    });
    const scope = {
      brandId: 'brand-1',
      organizationId: 'org-1',
      userId: 'user-1',
    };
    const input = {
      idempotencyKey: 'messages:conversation-1:draft:1',
      text: 'One draft only',
    };

    const first = await service.createDraft(
      scope,
      inbound.conversationId,
      input,
    );
    const repeated = await service.createDraft(
      scope,
      inbound.conversationId,
      input,
    );

    expect(repeated.id).toBe(first.id);
    expect(
      messages.filter(
        (message) => message.idempotencyKey === input.idempotencyKey,
      ),
    ).toHaveLength(1);
  });

  it.each([ActionOrigin.AGENT, ActionOrigin.WORKFLOW])(
    'never sends a YouTube reply a %s call asked for, and answers with the approval code',
    async (origin) => {
      const { service, youtubeService } = createContext();
      const inbound = await service.ingestInboundMessage({
        body: 'Inbound',
        brandId: 'brand-1',
        conversationType: 'comment',
        externalConversationId: 'thread-1',
        externalMessageId: 'comment-1',
        externalParentId: 'comment-1',
        organizationId: 'org-1',
        platform: 'youtube',
        sourceContentUrl: 'https://youtube.com/watch?v=video-1',
      });

      const error = await runWithActionOrigin({ origin }, () =>
        service.postReply(
          { brandId: 'brand-1', organizationId: 'org-1', userId: 'user-1' },
          inbound.conversationId,
          { idempotencyKey: 'agent-reply', text: 'Thanks' },
        ),
      ).catch((caught: unknown) => caught);

      expect(error).toBeInstanceOf(YoutubeMemberApprovalRequiredException);
      expect(youtubeService.postCommentReply).not.toHaveBeenCalled();
    },
  );

  it('refuses a YouTube reply an MCP call made, even once a card approved it', async () => {
    const { service, youtubeService } = createContext();
    const inbound = await service.ingestInboundMessage({
      body: 'Inbound',
      brandId: 'brand-1',
      conversationType: 'comment',
      externalConversationId: 'thread-1',
      externalMessageId: 'comment-1',
      externalParentId: 'comment-1',
      organizationId: 'org-1',
      platform: 'youtube',
      sourceContentUrl: 'https://youtube.com/watch?v=video-1',
    });

    const error = await runWithActionOrigin(
      { origin: ActionOrigin.MCP, youtubeApprovalId: 'mcp-approval-1' },
      () =>
        service.postReply(
          { brandId: 'brand-1', organizationId: 'org-1', userId: 'user-1' },
          inbound.conversationId,
          { idempotencyKey: 'card-reply', text: 'Thanks' },
        ),
    ).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(YoutubeAppOnlyException);
    expect(youtubeService.postCommentReply).not.toHaveBeenCalled();
  });

  it('posts replies idempotently through the connected YouTube account', async () => {
    const { messages, service, youtubeService } = createContext();
    const inbound = await service.ingestInboundMessage({
      body: 'Inbound',
      brandId: 'brand-1',
      conversationType: 'comment',
      externalConversationId: 'thread-1',
      externalMessageId: 'comment-1',
      externalParentId: 'comment-1',
      organizationId: 'org-1',
      platform: 'youtube',
      sourceContentUrl: 'https://youtube.com/watch?v=video-1',
    });

    const first = await service.postReply(
      { brandId: 'brand-1', organizationId: 'org-1', userId: 'user-1' },
      inbound.conversationId,
      {
        idempotencyKey: 'same-action',
        text: 'Thanks for the comment',
        workflowRunId: 'workflow-run-1',
      },
    );
    const second = await service.postReply(
      { brandId: 'brand-1', organizationId: 'org-1', userId: 'user-1' },
      inbound.conversationId,
      {
        idempotencyKey: 'same-action',
        text: 'Thanks for the comment',
        workflowRunId: 'workflow-run-1',
      },
    );

    expect(first.id).toBe(second.id);
    expect(
      messages.filter((message) => message.direction === 'outbound'),
    ).toHaveLength(1);
    expect(youtubeService.postCommentReply).toHaveBeenCalledTimes(1);
    expect(first.actionProvenance).toMatchObject({
      action: 'post_reply',
      actedAt: expect.any(String),
      actorType: 'workflow',
      platform: 'youtube',
      status: 'sent',
      userId: 'user-1',
      workflowRunId: 'workflow-run-1',
    });
    expect(first.workflowRunId).toBe('workflow-run-1');
    expect(first.origin).toBe('WORKFLOW');
    expect(first.status).toBe('sent');
  });

  it('claims a reply idempotency key before concurrent provider calls', async () => {
    const { instagramService, messages, service } = createContext();
    const inbound = await service.ingestInboundMessage({
      body: 'Inbound',
      brandId: 'brand-1',
      conversationType: 'comment',
      externalConversationId: 'thread-1',
      externalMessageId: 'comment-1',
      externalParentId: 'comment-1',
      organizationId: 'org-1',
      participantExternalId: 'author-1',
      platform: 'instagram',
    });
    const scope = {
      brandId: 'brand-1',
      organizationId: 'org-1',
      userId: 'user-1',
    };
    const input = {
      idempotencyKey: 'concurrent-reply',
      text: 'Thanks for the comment',
    };

    const results = await Promise.all([
      service
        .postReply(scope, inbound.conversationId, input)
        .catch((error: unknown) => error),
      service
        .postReply(scope, inbound.conversationId, input)
        .catch((error: unknown) => error),
    ]);

    expect(instagramService.replyToComment).toHaveBeenCalledTimes(1);
    expect(
      messages.filter(
        (message) => message.idempotencyKey === input.idempotencyKey,
      ),
    ).toEqual([
      expect.objectContaining({
        conversationId: inbound.conversationId,
        organizationId: scope.organizationId,
        status: 'sent',
      }),
    ]);
    expect(
      results.every(
        (result) =>
          result instanceof ConflictException ||
          (typeof result === 'object' && result !== null && 'id' in result),
      ),
    ).toBe(true);
  });

  it('claims a DM idempotency key before concurrent provider calls', async () => {
    const { instagramService, messages, service } = createContext();
    const inbound = await service.ingestInboundMessage({
      body: 'Inbound',
      brandId: 'brand-1',
      conversationType: 'dm',
      externalConversationId: 'thread-1',
      externalMessageId: 'message-1',
      organizationId: 'org-1',
      participantExternalId: 'author-1',
      platform: 'instagram',
    });
    const scope = {
      brandId: 'brand-1',
      organizationId: 'org-1',
      userId: 'user-1',
    };
    const input = {
      idempotencyKey: 'concurrent-dm',
      recipientId: 'author-1',
      text: 'Following up',
    };

    const results = await Promise.all([
      service
        .sendDm(scope, inbound.conversationId, input)
        .catch((error: unknown) => error),
      service
        .sendDm(scope, inbound.conversationId, input)
        .catch((error: unknown) => error),
    ]);

    expect(instagramService.sendDirectMessage).toHaveBeenCalledTimes(1);
    expect(
      messages.filter(
        (message) => message.idempotencyKey === input.idempotencyKey,
      ),
    ).toEqual([
      expect.objectContaining({
        conversationId: inbound.conversationId,
        organizationId: scope.organizationId,
        status: 'sent',
      }),
    ]);
    expect(
      results.every(
        (result) =>
          result instanceof ConflictException ||
          (typeof result === 'object' && result !== null && 'id' in result),
      ),
    ).toBe(true);
  });

  it('reaches an Instagram commenter by a private reply to their comment', async () => {
    const { instagramService, service } = createContext();
    const inbound = await service.ingestInboundMessage({
      body: 'LINK please',
      brandId: 'brand-1',
      conversationType: 'comment',
      credentialId: 'credential-1',
      externalConversationId: 'thread-1',
      externalMessageId: 'comment-1',
      externalParentId: 'comment-1',
      organizationId: 'org-1',
      participantExternalId: 'author-1',
      platform: 'instagram',
    });

    await service.sendDm(
      { brandId: 'brand-1', organizationId: 'org-1', userId: 'user-1' },
      inbound.conversationId,
      { recipientId: 'author-1', text: 'Here is the link' },
    );

    expect(instagramService.sendPrivateReply).toHaveBeenCalledWith(
      'org-1',
      'brand-1',
      'comment-1',
      'Here is the link',
      'credential-1',
    );
    expect(instagramService.sendDirectMessage).not.toHaveBeenCalled();
  });

  it('reclaims a failed reply reservation and retries the provider once', async () => {
    const { instagramService, messages, service } = createContext();
    const inbound = await service.ingestInboundMessage({
      body: 'Inbound',
      brandId: 'brand-1',
      conversationType: 'comment',
      externalConversationId: 'thread-1',
      externalMessageId: 'comment-1',
      externalParentId: 'comment-1',
      organizationId: 'org-1',
      participantExternalId: 'author-1',
      platform: 'instagram',
    });
    const scope = {
      brandId: 'brand-1',
      organizationId: 'org-1',
      userId: 'user-1',
    };
    const input = {
      idempotencyKey: 'retry-reply',
      text: 'Thanks for the comment',
    };
    instagramService.replyToComment
      .mockRejectedValueOnce(new Error('provider unavailable'))
      .mockResolvedValueOnce({ commentId: 'ig-reply-retried' });

    await expect(
      service.postReply(scope, inbound.conversationId, input),
    ).rejects.toThrow('provider unavailable');
    expect(messages).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          failureReason: 'provider unavailable',
          idempotencyKey: input.idempotencyKey,
          status: 'failed',
        }),
      ]),
    );

    const retried = await service.postReply(
      scope,
      inbound.conversationId,
      input,
    );

    expect(instagramService.replyToComment).toHaveBeenCalledTimes(2);
    expect(
      messages.filter(
        (message) => message.idempotencyKey === input.idempotencyKey,
      ),
    ).toHaveLength(1);
    expect(retried).toMatchObject({
      externalMessageId: 'ig-reply-retried',
      failureReason: null,
      status: 'sent',
    });
  });

  it('queues comment trigger workflows when the inbound message has a user owner', async () => {
    const { conversations, queueService, service } = createContext();

    const message = await service.ingestInboundMessage({
      body: 'Need help with pricing',
      brandId: 'brand-1',
      conversationType: 'comment',
      credentialId: 'credential-1',
      externalConversationId: 'thread-1',
      externalMessageId: 'comment-1',
      externalParentId: 'comment-1',
      organizationId: 'org-1',
      participantExternalId: 'author-1',
      participantHandle: '@taylor',
      platform: 'youtube',
      sourceContentId: 'video-1',
      sourceContentUrl: 'https://youtube.com/watch?v=video-1',
      userId: 'user-1',
    });

    expect(queueService.queueTriggerEvent).toHaveBeenCalledWith(
      {
        data: expect.objectContaining({
          authorId: 'author-1',
          authorUsername: '@taylor',
          brandId: 'brand-1',
          commentId: 'comment-1',
          conversationId: message.conversationId,
          contentId: 'video-1',
          contentUrl: 'https://youtube.com/watch?v=video-1',
          credentialId: 'credential-1',
          messageId: message.id,
          parentId: 'comment-1',
          platform: 'youtube',
          postId: 'comment-1',
          text: 'Need help with pricing',
        }),
        organizationId: 'org-1',
        platform: 'youtube',
        type: 'commentTrigger',
        userId: 'user-1',
      },
      {
        jobId: `social-comment-trigger-org-1-${message.id}`,
      },
    );
    expect(conversations[0].metadata).toMatchObject({
      lastWorkflowTriggerJobId: 'workflow-job-1',
    });
  });

  it('repairs a failed comment trigger once across concurrent re-ingestion', async () => {
    const { conversations, messages, prisma, queueService, service } =
      createContext();
    const input = {
      body: 'Need help with pricing',
      brandId: 'brand-1',
      conversationType: 'comment',
      credentialId: 'credential-1',
      externalConversationId: 'thread-1',
      externalMessageId: 'comment-1',
      externalParentId: 'comment-1',
      organizationId: 'org-1',
      participantExternalId: 'author-1',
      platform: 'youtube',
      sourceContentId: 'video-1',
      userId: 'user-1',
    };
    queueService.queueTriggerEvent
      .mockRejectedValueOnce(new Error('redis unavailable'))
      .mockResolvedValue('workflow-job-retry');

    const inbound = await service.ingestInboundMessage(input);

    expect(messages).toHaveLength(1);
    expect(messages[0]).toMatchObject({
      workflowTriggerError: 'redis unavailable',
      workflowTriggerStatus: 'failed',
    });
    expect(conversations[0].automationState).toBe('failed');

    const [firstRetry, secondRetry] = await Promise.all([
      service.ingestInboundMessage(input),
      service.ingestInboundMessage(input),
    ]);

    expect(firstRetry.id).toBe(inbound.id);
    expect(secondRetry.id).toBe(inbound.id);
    expect(messages).toHaveLength(1);
    expect(queueService.queueTriggerEvent).toHaveBeenCalledTimes(2);
    expect(queueService.queueTriggerEvent).toHaveBeenLastCalledWith(
      expect.objectContaining({
        organizationId: 'org-1',
        type: 'commentTrigger',
        userId: 'user-1',
      }),
      {
        jobId: `social-comment-trigger-org-1-${inbound.id}`,
      },
    );
    expect(messages[0]).toMatchObject({
      workflowTriggerError: null,
      workflowTriggerJobId: 'workflow-job-retry',
      workflowTriggerQueuedAt: expect.any(Date),
      workflowTriggerStatus: 'queued',
    });
    for (const call of prisma.socialMessage.updateMany.mock.calls) {
      expect(call[0].where).toMatchObject({
        conversationId: inbound.conversationId,
        id: inbound.id,
        isDeleted: false,
        organizationId: 'org-1',
      });
    }
    expect(conversations[0]).toMatchObject({
      automationState: 'manual',
      metadata: expect.objectContaining({
        lastWorkflowTriggerJobId: 'workflow-job-retry',
        workflowTriggerError: null,
        workflowTriggerFailedAt: null,
      }),
    });
  });

  it('keeps the messages surface lifecycle connected from ingestion to workflow approval', async () => {
    const { conversations, messages, queueService, service, youtubeService } =
      createContext();
    const scope = {
      brandId: 'brand-1',
      organizationId: 'org-1',
      userId: 'user-1',
    };
    const inboundInput = {
      body: '<p>Need pricing help</p>',
      brandId: 'brand-1',
      conversationType: 'comment',
      credentialId: 'credential-1',
      externalConversationId: 'thread-1',
      externalMessageId: 'comment-1',
      externalParentId: 'comment-1',
      organizationId: 'org-1',
      participantExternalId: 'author-1',
      participantHandle: '@taylor',
      participantName: 'Taylor',
      platform: 'youtube',
      sourceContentId: 'video-1',
      sourceContentTitle: 'Launch video',
      sourceContentUrl: 'https://youtube.com/watch?v=video-1',
      userId: 'user-1',
    };

    const inbound = await service.ingestInboundMessage(inboundInput);
    const duplicate = await service.ingestInboundMessage(inboundInput);

    expect(duplicate.id).toBe(inbound.id);
    expect(
      messages.filter((message) => message.direction === 'inbound'),
    ).toHaveLength(1);
    expect(queueService.queueTriggerEvent).toHaveBeenCalledTimes(1);

    const inbox = await service.listConversations(scope, {
      platform: 'youtube',
      search: 'pricing',
      unread: true,
    });
    expect(inbox.docs).toHaveLength(1);
    expect(inbox.docs[0]).toMatchObject({
      availability: expect.objectContaining({
        canPostReply: true,
        canSendDm: false,
      }),
      id: inbound.conversationId,
      latestMessageText: 'Need pricing help',
      unreadCount: 1,
    });

    const draft = await service.createDraft(scope, inbound.conversationId, {
      messageType: 'reply',
      text: '<strong>Try this answer</strong>',
      workflowRunId: 'workflow-run-1',
    });
    expect(draft).toMatchObject({
      actionProvenance: {
        action: 'draft',
        actedAt: expect.any(String),
        actorType: 'workflow',
        platform: 'youtube',
        status: 'draft',
        userId: 'user-1',
        workflowRunId: 'workflow-run-1',
      },
      body: 'Try this answer',
      status: 'draft',
    });

    const threadBeforeApproval = await service.listMessages(
      scope,
      inbound.conversationId,
      { limit: 10 },
    );
    expect(threadBeforeApproval.docs.map((message) => message.status)).toEqual(
      expect.arrayContaining(['received', 'draft']),
    );

    const sent = await service.approveDraft(
      scope,
      inbound.conversationId,
      draft.id,
    );

    expect(youtubeService.postCommentReply).toHaveBeenCalledWith(
      'org-1',
      'brand-1',
      'comment-1',
      'Try this answer',
      'credential-1',
    );
    expect(sent).toMatchObject({
      actionProvenance: {
        action: 'post_reply',
        actedAt: expect.any(String),
        actorType: 'workflow',
        platform: 'youtube',
        status: 'sent',
        userId: 'user-1',
        workflowRunId: 'workflow-run-1',
      },
      status: 'sent',
      workflowRunId: 'workflow-run-1',
    });
    expect(messages.find((message) => message.id === draft.id)).toMatchObject({
      actionProvenance: expect.objectContaining({
        approvedBy: 'user-1',
        approvedMessageId: sent.id,
      }),
      status: 'approved',
    });
    expect(conversations[0]).toMatchObject({
      automationState: 'automated',
      latestMessageText: 'Try this answer',
      needsReview: false,
      unreadCount: 0,
    });
  });

  it('approves a draft by publishing once and marking the draft approved', async () => {
    const { messages, service, youtubeService } = createContext();
    const inbound = await service.ingestInboundMessage({
      body: 'Inbound',
      brandId: 'brand-1',
      conversationType: 'comment',
      externalConversationId: 'thread-1',
      externalMessageId: 'comment-1',
      externalParentId: 'comment-1',
      organizationId: 'org-1',
      platform: 'youtube',
      sourceContentUrl: 'https://youtube.com/watch?v=video-1',
    });
    const scope = {
      brandId: 'brand-1',
      organizationId: 'org-1',
      userId: 'user-1',
    };

    const draft = await service.createDraft(scope, inbound.conversationId, {
      text: 'Drafted answer',
      workflowRunId: 'workflow-run-1',
    });
    const sent = await service.approveDraft(
      scope,
      inbound.conversationId,
      draft.id,
    );

    expect(youtubeService.postCommentReply).toHaveBeenCalledTimes(1);
    expect(sent.status).toBe('sent');
    expect(sent.workflowRunId).toBe('workflow-run-1');
    expect(messages.find((message) => message.id === draft.id)).toMatchObject({
      actionProvenance: expect.objectContaining({
        approvedBy: 'user-1',
        approvedMessageId: sent.id,
      }),
      status: 'approved',
    });
  });

  it('prevents another tenant from reading or acting on a conversation', async () => {
    const { service, youtubeService } = createContext();
    const inbound = await service.ingestInboundMessage({
      body: 'Tenant scoped inbound',
      brandId: 'brand-1',
      conversationType: 'comment',
      externalConversationId: 'thread-1',
      externalMessageId: 'comment-1',
      externalParentId: 'comment-1',
      organizationId: 'org-1',
      platform: 'youtube',
      sourceContentUrl: 'https://youtube.com/watch?v=video-1',
    });
    const wrongTenantScope = {
      brandId: 'brand-1',
      organizationId: 'org-2',
      userId: 'user-2',
    };

    await expect(
      service.getConversation(wrongTenantScope, inbound.conversationId),
    ).rejects.toThrow('Social conversation not found');
    await expect(
      service.postReply(wrongTenantScope, inbound.conversationId, {
        text: 'Cross-tenant reply',
      }),
    ).rejects.toThrow('Social conversation not found');
    expect(youtubeService.postCommentReply).not.toHaveBeenCalled();
  });

  it('blocks YouTube DMs with a provider-specific reason', async () => {
    const { service } = createContext();
    const inbound = await service.ingestInboundMessage({
      body: 'Inbound',
      brandId: 'brand-1',
      conversationType: 'comment',
      externalConversationId: 'thread-1',
      externalMessageId: 'comment-1',
      externalParentId: 'comment-1',
      organizationId: 'org-1',
      platform: 'youtube',
    });

    await expect(
      service.sendDm(
        { brandId: 'brand-1', organizationId: 'org-1', userId: 'user-1' },
        inbound.conversationId,
        { text: 'Follow up' },
      ),
    ).rejects.toThrow(BadRequestException);
  });

  describe('X replies from the thread view', () => {
    const scope = {
      brandId: 'brand-1',
      organizationId: 'org-1',
      userId: 'user-1',
    };

    async function ingestXMention(
      service: SocialInboxService,
      overrides: { createdAt?: Date; externalMessageId?: string } = {},
    ) {
      return service.ingestInboundMessage({
        accountHandle: 'genfeed',
        body: '@genfeed love this',
        brandId: 'brand-1',
        conversationType: SocialConversationType.COMMENT,
        createdAt: overrides.createdAt,
        credentialId: 'x-credential-1',
        externalConversationId: 'x-conversation-1',
        externalMessageId: overrides.externalMessageId ?? 'tweet-1',
        externalParentId: overrides.externalMessageId ?? 'tweet-1',
        organizationId: 'org-1',
        participantExternalId: 'x-user-1',
        participantHandle: 'fan',
        platform: Platform.TWITTER,
      });
    }

    it('posts the reply on X under the latest inbound tweet with the conversation credential', async () => {
      const { messages, service, systemWorkflowRunner, twitterService } =
        createContext();
      // The posted reply's parent id has to survive the action contracts.
      enforceOutputContracts(systemWorkflowRunner);
      const first = await ingestXMention(service, {
        createdAt: new Date('2026-09-01T10:00:00Z'),
        externalMessageId: 'tweet-1',
      });
      await ingestXMention(service, {
        createdAt: new Date('2026-09-01T11:00:00Z'),
        externalMessageId: 'tweet-2',
      });

      const sent = await service.postReply(scope, first.conversationId, {
        idempotencyKey: 'x-reply',
        text: 'Thanks for the love',
      });

      expect(twitterService.postTweet).toHaveBeenCalledTimes(1);
      expect(twitterService.postTweet).toHaveBeenCalledWith(
        'org-1',
        'brand-1',
        'Thanks for the love',
        'tweet-2',
        {},
        'x-credential-1',
      );
      expect(sent).toMatchObject({
        direction: 'outbound',
        externalMessageId: 'x-reply-1',
        externalParentMessageId: 'tweet-2',
        failureReason: null,
        messageType: 'reply',
        organizationId: 'org-1',
        platform: Platform.TWITTER,
        origin: 'INBOX',
        sourceUrl: 'https://x.com/genfeed/status/x-reply-1',
        status: 'sent',
      });
      expect(sent.actionProvenance).toMatchObject({
        action: 'post_reply',
        platform: Platform.TWITTER,
        status: 'sent',
      });
      expect(
        messages.filter((message) => message.direction === 'outbound'),
      ).toHaveLength(1);
    });

    it('surfaces an X API failure as a mapped bad-gateway error and marks the reply failed', async () => {
      const { messages, service, systemWorkflowRunner, twitterService } =
        createContext();
      enforceOutputContracts(systemWorkflowRunner);
      const inbound = await ingestXMention(service);
      twitterService.postTweet.mockRejectedValueOnce(
        Object.assign(new Error('Request failed with code 429'), {
          code: 429,
        }),
      );

      const result = service.postReply(scope, inbound.conversationId, {
        idempotencyKey: 'x-reply-429',
        text: 'Thanks',
      });

      await expect(result).rejects.toBeInstanceOf(BadGatewayException);
      await expect(result).rejects.toThrow(X_RATE_LIMIT_ERROR);
      expect(
        messages.find((message) => message.idempotencyKey === 'x-reply-429'),
      ).toMatchObject({
        direction: 'outbound',
        failureReason: X_RATE_LIMIT_ERROR,
        status: 'failed',
      });
    });

    it('never posts on X for another tenant', async () => {
      const { service, twitterService } = createContext();
      const inbound = await ingestXMention(service);

      await expect(
        service.postReply(
          { brandId: 'brand-1', organizationId: 'org-2', userId: 'user-2' },
          inbound.conversationId,
          { text: 'Cross-tenant reply' },
        ),
      ).rejects.toThrow('Social conversation not found');
      expect(twitterService.postTweet).not.toHaveBeenCalled();
    });

    it('refuses X DMs before any provider call, even with a stale stored flag', async () => {
      const { conversations, service, twitterService } = createContext();
      const inbound = await ingestXMention(service);
      conversations[0].availability = { canPostReply: true, canSendDm: true };

      const conversation = await service.getConversation(
        scope,
        inbound.conversationId,
      );
      expect(conversation.availability).toMatchObject({
        canSendDm: false,
        sendDmReason: TWITTER_DM_REASON,
      });
      await expect(
        service.sendDm(scope, inbound.conversationId, { text: 'Hi' }),
      ).rejects.toThrow(TWITTER_DM_REASON);
      expect(twitterService.postTweet).not.toHaveBeenCalled();
    });
  });

  describe('ingestYoutubeComments', () => {
    function seedSweep(context: TestContext): void {
      context.prisma.credential.findMany.mockResolvedValue([
        {
          brandId: 'brand-1',
          externalHandle: '@channel',
          externalId: 'channel-1',
          externalName: 'Channel',
          id: 'credential-1',
          label: 'Channel',
          organizationId: 'org-1',
          platform: CredentialPlatform.YOUTUBE,
          userId: 'user-1',
          username: 'channel',
        },
      ]);
      context.prisma.post.findMany.mockResolvedValue([
        {
          brandId: 'brand-1',
          description: 'Launch recap',
          externalId: 'video-1',
          id: 'post-1',
          label: 'Launch',
          url: 'https://youtube.com/watch?v=video-1',
        },
      ]);
      // Two comments share thread-1 (a comment + its reply); one is on thread-2.
      context.youtubeService.listVideoComments.mockResolvedValue([
        {
          authorChannelId: 'author-1',
          authorDisplayName: 'Taylor',
          commentId: 'comment-1',
          createdAt: new Date('2026-01-01T00:00:00.000Z'),
          text: 'First comment',
          threadId: 'thread-1',
        },
        {
          authorChannelId: 'author-2',
          authorDisplayName: 'Jordan',
          commentId: 'comment-2',
          createdAt: new Date('2026-01-01T00:01:00.000Z'),
          text: 'Reply in same thread',
          threadId: 'thread-1',
        },
        {
          authorChannelId: 'author-3',
          authorDisplayName: 'Sam',
          commentId: 'comment-3',
          createdAt: new Date('2026-01-01T00:02:00.000Z'),
          text: 'Another thread',
          threadId: 'thread-2',
        },
      ]);
    }

    it('syncs a specific credential regardless of the active brand', async () => {
      const context = createContext();
      seedSweep(context);

      await context.service.ingestYoutubeComments(
        { brandId: 'brand-active', organizationId: 'org-1', userId: 'user-1' },
        { credentialId: 'credential-1', limit: 50 },
      );

      const where = context.prisma.credential.findMany.mock.calls[0]?.[0].where;
      expect(where).toMatchObject({
        id: 'credential-1',
        isDeleted: false,
        organizationId: 'org-1',
      });
      expect(where).not.toHaveProperty('brandId');
    });

    it('limits a sweep without a credential id to the active brand', async () => {
      const context = createContext();
      seedSweep(context);

      await context.service.ingestYoutubeComments(
        { brandId: 'brand-active', organizationId: 'org-1', userId: 'user-1' },
        { limit: 50 },
      );

      expect(
        context.prisma.credential.findMany.mock.calls[0]?.[0].where,
      ).toMatchObject({ brandId: 'brand-active' });
    });

    it('dedups via batched findMany keyed by external ids, scoped to the org', async () => {
      const context = createContext();
      seedSweep(context);

      const result = await context.service.ingestYoutubeComments(
        { brandId: 'brand-1', organizationId: 'org-1', userId: 'user-1' },
        { limit: 50 },
      );

      expect(context.prisma.post.findMany).toHaveBeenCalledWith({
        orderBy: OWNED_INBOX_POST_ORDER_BY,
        take: 20,
        where: {
          organizationId: 'org-1',
          isDeleted: false,
          ...publicYoutubeInboxPostFilter({
            id: 'credential-1',
            brandId: 'brand-1',
            externalId: 'channel-1',
            organizationId: 'org-1',
            platform: CredentialPlatform.YOUTUBE,
          }),
        },
      });

      // thread-1 counted once despite two comments; thread-2 once.
      expect(result).toEqual({
        commentsSeen: 3,
        conversationsCreated: 2,
        credentialsScanned: 1,
        messagesCreated: 3,
        postFailures: [],
        postsScanned: 1,
      });
      expect(context.conversations).toHaveLength(2);
      expect(context.messages).toHaveLength(3);

      // One batched lookup per entity for the post, not a findFirst pair each.
      expect(context.prisma.socialConversation.findMany).toHaveBeenCalledTimes(
        1,
      );
      expect(context.prisma.socialMessage.findMany).toHaveBeenCalledTimes(1);

      const conversationWhere =
        context.prisma.socialConversation.findMany.mock.calls[0][0].where;
      expect(conversationWhere).toMatchObject({
        externalConversationId: { in: ['thread-1', 'thread-2'] },
        isDeleted: false,
        organizationId: 'org-1',
        platform: 'youtube',
      });

      const messageWhere =
        context.prisma.socialMessage.findMany.mock.calls[0][0].where;
      expect(messageWhere).toMatchObject({
        externalMessageId: { in: ['comment-1', 'comment-2', 'comment-3'] },
        isDeleted: false,
        organizationId: 'org-1',
        platform: 'youtube',
      });
    });

    it('is idempotent — a second sweep of the same comments creates nothing new', async () => {
      const context = createContext();
      seedSweep(context);
      const scope = {
        brandId: 'brand-1',
        organizationId: 'org-1',
        userId: 'user-1',
      };

      await context.service.ingestYoutubeComments(scope, { limit: 50 });
      const second = await context.service.ingestYoutubeComments(scope, {
        limit: 50,
      });

      expect(second).toEqual({
        commentsSeen: 3,
        conversationsCreated: 0,
        credentialsScanned: 1,
        messagesCreated: 0,
        postFailures: [],
        postsScanned: 1,
      });
      expect(context.conversations).toHaveLength(2);
      expect(context.messages).toHaveLength(3);
    });

    it('skips the per-comment lookups for already-known comments on a resweep', async () => {
      const context = createContext();
      seedSweep(context);
      const scope = {
        brandId: 'brand-1',
        organizationId: 'org-1',
        userId: 'user-1',
      };

      await context.service.ingestYoutubeComments(scope, { limit: 50 });

      context.prisma.socialConversation.findFirst.mockClear();
      context.prisma.socialMessage.findFirst.mockClear();
      context.queueService.queueTriggerEvent.mockClear();

      const second = await context.service.ingestYoutubeComments(scope, {
        limit: 50,
      });

      expect(second).toEqual({
        commentsSeen: 3,
        conversationsCreated: 0,
        credentialsScanned: 1,
        messagesCreated: 0,
        postFailures: [],
        postsScanned: 1,
      });
      // The batched dedup already told us these rows exist; a resweep must not
      // re-run the findOrCreateConversation + findFirst pair per comment.
      expect(
        context.prisma.socialConversation.findFirst,
      ).not.toHaveBeenCalled();
      expect(context.prisma.socialMessage.findFirst).not.toHaveBeenCalled();
      // Their triggers are queued already.
      expect(context.queueService.queueTriggerEvent).not.toHaveBeenCalled();
    });

    it('tries a failed trigger again on a resweep, and only that one', async () => {
      const context = createContext();
      seedSweep(context);
      const scope = {
        brandId: 'brand-1',
        organizationId: 'org-1',
        userId: 'user-1',
      };
      await context.service.ingestYoutubeComments(scope, { limit: 50 });
      context.queueService.queueTriggerEvent.mockClear();
      const [failed] = context.messages;
      failed.workflowTriggerStatus = 'failed';

      await context.service.ingestYoutubeComments(scope, { limit: 50 });

      expect(
        context.queueService.queueTriggerEvent.mock.calls.map(
          ([event]) => event.data.messageId,
        ),
      ).toEqual([failed.id]);
      expect(failed.workflowTriggerStatus).toBe('queued');
    });

    it('records one owned-post failure and continues the sweep', async () => {
      const context = createContext();
      const ownedPostToken = 'owned-post-token';
      const tenantToken = 'tenant-scope-token';
      context.prisma.credential.findMany.mockResolvedValue([
        {
          brandId: 'brand-1',
          externalHandle: '@channel',
          externalId: 'channel-1',
          externalName: 'Channel',
          id: 'credential-1',
          label: 'Channel',
          userId: 'user-1',
          username: 'channel',
        },
      ]);
      context.prisma.post.findMany.mockResolvedValue([
        {
          brandId: 'brand-1',
          description: 'Owned upload',
          externalId: ownedPostToken,
          id: 'post-failed',
          label: 'Owned',
          url: null,
        },
        {
          brandId: 'brand-1',
          description: 'Sibling upload',
          externalId: 'kept-post-token',
          id: 'post-kept',
          label: 'Sibling',
          url: null,
        },
      ]);
      context.youtubeService.listVideoComments.mockImplementation(
        async (...args: readonly unknown[]) => {
          if (args[2] === ownedPostToken) {
            throw new Error(
              `comments.list failed for ${ownedPostToken} in ${tenantToken}`,
            );
          }
          return [
            {
              authorChannelId: 'author-1',
              authorDisplayName: 'Taylor',
              commentId: 'comment-kept',
              createdAt: new Date('2026-01-02T00:00:00.000Z'),
              text: 'Still imported',
              threadId: 'thread-kept',
            },
          ];
        },
      );

      const result = await context.service.ingestYoutubeComments(
        {
          brandId: 'brand-1',
          organizationId: tenantToken,
          userId: 'user-1',
        },
        { limit: 25 },
      );

      expect(result).toEqual({
        commentsSeen: 1,
        conversationsCreated: 1,
        credentialsScanned: 1,
        messagesCreated: 1,
        postsScanned: 2,
        postFailures: [
          {
            errorName: 'Error',
            message: 'comments.list failed for [redacted] in [redacted]',
            postId: 'post-failed',
          },
        ],
      });
      expect(context.youtubeService.listVideoComments).toHaveBeenCalledTimes(2);
      const logged = JSON.stringify(context.logger.warn.mock.calls);
      const diagnosed = JSON.stringify(result);
      expect(logged).not.toContain(ownedPostToken);
      expect(logged).not.toContain(tenantToken);
      expect(diagnosed).not.toContain(ownedPostToken);
      expect(diagnosed).not.toContain(tenantToken);
    });
  });

  describe('ingestInstagramComments', () => {
    function seedSweep(context: TestContext): void {
      context.prisma.credential.findMany.mockResolvedValue([
        {
          brandId: 'brand-1',
          externalHandle: '@studio',
          externalId: 'ig-account-1',
          externalName: 'Studio',
          id: 'credential-1',
          label: 'Studio',
          userId: 'user-1',
          username: 'studio',
        },
      ]);
      context.prisma.post.findMany.mockResolvedValue([
        {
          brandId: 'brand-1',
          description: 'Launch recap',
          externalId: 'media-1',
          id: 'post-1',
          label: 'Launch',
          url: 'https://instagram.com/p/media-1',
        },
      ]);
      // A top-level comment and its reply share thread ig-comment-1.
      context.instagramService.listMediaComments.mockResolvedValue([
        {
          authorExternalId: 'ig-author-1',
          authorUsername: 'taylor',
          commentId: 'ig-comment-1',
          createdAt: new Date('2026-01-01T00:00:00.000Z'),
          text: 'Love this',
          threadId: 'ig-comment-1',
        },
        {
          authorExternalId: 'ig-author-2',
          authorUsername: 'jordan',
          commentId: 'ig-comment-2',
          createdAt: new Date('2026-01-01T00:01:00.000Z'),
          text: 'Same here',
          threadId: 'ig-comment-1',
        },
      ]);
    }

    it('keeps the whole text of an unlabelled post as the excerpt', async () => {
      const context = createContext();
      seedSweep(context);
      const description = 'word '.repeat(60).trim();
      context.prisma.post.findMany.mockResolvedValue([
        {
          brandId: 'brand-1',
          description,
          externalId: 'media-1',
          id: 'post-long',
          label: null,
          url: null,
        },
      ]);

      await context.service.ingestInstagramComments(
        { brandId: 'brand-1', organizationId: 'org-1', userId: 'user-1' },
        { limit: 50 },
      );

      expect(context.conversations[0]?.sourceContentTitle).toBe(description);
    });

    it('ingests comments as comment conversations scoped to the org', async () => {
      const context = createContext();
      seedSweep(context);

      const result = await context.service.ingestInstagramComments(
        { brandId: 'brand-1', organizationId: 'org-1', userId: 'user-1' },
        { limit: 50 },
      );

      expect(result).toEqual({ conversationsCreated: 1, messagesCreated: 2 });
      expect(context.conversations).toHaveLength(1);
      expect(context.conversations[0]).toMatchObject({
        conversationType: SocialConversationType.COMMENT,
        externalConversationId: 'ig-comment-1',
        platform: Platform.INSTAGRAM,
        sourceContentId: 'media-1',
      });

      // Only connected Instagram credentials are swept.
      expect(context.prisma.credential.findMany).toHaveBeenCalledWith({
        where: expect.objectContaining({
          isConnected: true,
          isDeleted: false,
          organizationId: 'org-1',
          platform: CredentialPlatform.INSTAGRAM,
        }),
      });

      const messageWhere =
        context.prisma.socialMessage.findMany.mock.calls[0][0].where;
      expect(messageWhere).toMatchObject({
        externalMessageId: { in: ['ig-comment-1', 'ig-comment-2'] },
        isDeleted: false,
        organizationId: 'org-1',
        platform: Platform.INSTAGRAM,
      });
    });

    it('is idempotent — a second sweep of the same comments creates nothing new', async () => {
      const context = createContext();
      seedSweep(context);
      const scope = {
        brandId: 'brand-1',
        organizationId: 'org-1',
        userId: 'user-1',
      };

      await context.service.ingestInstagramComments(scope, { limit: 50 });
      const second = await context.service.ingestInstagramComments(scope, {
        limit: 50,
      });

      expect(second).toEqual({ conversationsCreated: 0, messagesCreated: 0 });
      expect(context.conversations).toHaveLength(1);
      expect(context.messages).toHaveLength(2);
    });
  });

  describe('Facebook Page comments', () => {
    const scope = {
      brandId: 'brand-1',
      organizationId: 'org-1',
      userId: 'user-1',
    };

    function seedPage(context: TestContext): void {
      context.prisma.credential.findMany.mockResolvedValue([
        {
          brandId: 'brand-1',
          externalHandle: null,
          externalId: 'page-1',
          externalName: 'Acme Page',
          id: 'fb-credential-1',
          label: 'Acme Page',
          userId: 'user-1',
          username: null,
        },
      ]);
      // A top-level comment, a reply to it, and the Page's own answer.
      context.facebookInboxService.listPageComments.mockResolvedValue([
        {
          authorExternalId: 'fb-author-1',
          authorName: 'Taylor',
          commentId: 'page-1_55',
          createdAt: new Date('2026-11-23T10:00:00.000Z'),
          isFromPage: false,
          postId: 'page-1_9',
          postTitle: 'Launch day',
          postUrl: 'https://facebook.example/page-1/posts/9',
          text: 'Love this',
          threadId: 'page-1_55',
        },
        {
          authorExternalId: 'fb-author-2',
          authorName: 'Jordan',
          commentId: 'page-1_56',
          createdAt: new Date('2026-11-23T10:05:00.000Z'),
          isFromPage: false,
          postId: 'page-1_9',
          postTitle: 'Launch day',
          postUrl: 'https://facebook.example/page-1/posts/9',
          text: 'Same here',
          threadId: 'page-1_55',
        },
        {
          authorExternalId: 'page-1',
          authorName: 'Acme Page',
          commentId: 'page-1_57',
          createdAt: new Date('2026-11-23T10:10:00.000Z'),
          isFromPage: true,
          postId: 'page-1_9',
          text: 'Thanks both!',
          threadId: 'page-1_55',
        },
      ]);
    }

    it('stores the comments and what the Page answered as one conversation under the Page post', async () => {
      const context = createContext();
      seedPage(context);

      const result = await context.service.ingestFacebookInbox(scope, {
        limit: 50,
      });

      expect(result).toEqual({ conversationsCreated: 1, messagesCreated: 2 });
      expect(context.conversations).toHaveLength(1);
      expect(context.conversations[0]).toMatchObject({
        brandId: 'brand-1',
        conversationType: SocialConversationType.COMMENT,
        credentialId: 'fb-credential-1',
        externalConversationId: 'page-1_55',
        organizationId: 'org-1',
        platform: Platform.FACEBOOK,
        sourceContentId: 'page-1_9',
        sourceContentTitle: 'Launch day',
        sourceContentUrl: 'https://facebook.example/page-1/posts/9',
      });
      expect(
        context.messages.map((message) => ({
          body: message.body,
          direction: message.direction,
          externalMessageId: message.externalMessageId,
          organizationId: message.organizationId,
        })),
      ).toEqual([
        {
          body: 'Love this',
          direction: 'inbound',
          externalMessageId: 'page-1_55',
          organizationId: 'org-1',
        },
        {
          body: 'Same here',
          direction: 'inbound',
          externalMessageId: 'page-1_56',
          organizationId: 'org-1',
        },
        {
          body: 'Thanks both!',
          direction: 'outbound',
          externalMessageId: 'page-1_57',
          organizationId: 'org-1',
        },
      ]);
    });

    it('is idempotent: a second sync of the same comments creates nothing new', async () => {
      const context = createContext();
      seedPage(context);

      await context.service.ingestFacebookInbox(scope, { limit: 50 });
      const second = await context.service.ingestFacebookInbox(scope, {
        limit: 50,
      });

      expect(second).toEqual({ conversationsCreated: 0, messagesCreated: 0 });
      expect(context.messages).toHaveLength(3);
    });

    it('stores the comments, then asks the user to reconnect when the grant cannot subscribe the Page', async () => {
      const context = createContext();
      seedPage(context);
      context.facebookInboxService.ensureWebhookSubscription.mockRejectedValue(
        new BadRequestException(
          'Reconnect the Meta account and grant pages_manage_metadata.',
        ),
      );

      await expect(
        context.service.ingestFacebookInbox(scope, { limit: 50 }),
      ).rejects.toThrow('grant pages_manage_metadata');
      expect(context.messages).toHaveLength(3);
    });

    it('keeps syncing when Meta fails to subscribe the Page for another reason', async () => {
      const context = createContext();
      seedPage(context);
      context.facebookInboxService.ensureWebhookSubscription.mockRejectedValue(
        new Error('Graph unavailable'),
      );

      await expect(
        context.service.ingestFacebookInbox(scope, { limit: 50 }),
      ).resolves.toEqual({ conversationsCreated: 1, messagesCreated: 2 });
    });

    it('answers a comment with a comment on it from the connected Page, and stores the sent reply', async () => {
      const context = createContext();
      seedPage(context);
      await context.service.ingestFacebookInbox(scope, { limit: 50 });
      const conversationId = context.conversations[0]?.id as string;

      const sent = await context.service.postReply(scope, conversationId, {
        idempotencyKey: 'fb-reply',
        text: 'Thank you!',
      });

      expect(context.facebookService.postComment).toHaveBeenCalledWith(
        'org-1',
        'brand-1',
        'page-1_55',
        'Thank you!',
        'fb-credential-1',
      );
      expect(sent).toMatchObject({
        body: 'Thank you!',
        direction: 'outbound',
        externalMessageId: 'fb-reply-1',
        status: 'sent',
      });
    });
  });

  describe('Threads replies', () => {
    const scope = {
      brandId: 'brand-1',
      organizationId: 'org-1',
      userId: 'user-1',
    };

    function seedAccount(context: TestContext): void {
      context.prisma.credential.findMany.mockResolvedValue([
        {
          brandId: 'brand-1',
          externalHandle: 'acme',
          externalId: 'threads-user-1',
          externalName: 'Acme',
          id: 'th-credential-1',
          label: 'Acme',
          userId: 'user-1',
          username: 'acme',
        },
      ]);
      // A reply to the post, a second one nested under it, and the account's own answer.
      context.threadsReplyService.listReplies.mockResolvedValue([
        {
          authorHandle: 'ada',
          createdAt: new Date('2026-11-23T10:00:00.000Z'),
          isOwn: false,
          parentId: 'post-9',
          postId: 'post-9',
          postTitle: 'Launch day',
          postUrl: 'https://threads.example/@acme/post/9',
          replyId: 'reply-1',
          text: 'Love this',
          threadId: 'reply-1',
        },
        {
          authorHandle: 'grace',
          createdAt: new Date('2026-11-23T10:05:00.000Z'),
          isOwn: false,
          parentId: 'reply-1',
          postId: 'post-9',
          postTitle: 'Launch day',
          postUrl: 'https://threads.example/@acme/post/9',
          replyId: 'reply-2',
          text: 'Same here',
          threadId: 'reply-1',
        },
        {
          authorHandle: 'acme',
          createdAt: new Date('2026-11-23T10:10:00.000Z'),
          isOwn: true,
          parentId: 'reply-2',
          postId: 'post-9',
          replyId: 'reply-3',
          text: 'Thanks both!',
          threadId: 'reply-1',
        },
      ]);
    }

    it('stores replies from other people as one comment conversation under the post', async () => {
      const context = createContext();
      seedAccount(context);

      const result = await context.service.ingestThreadsReplies(scope, {
        limit: 50,
      });

      expect(result).toEqual({ conversationsCreated: 1, messagesCreated: 2 });
      expect(context.conversations).toHaveLength(1);
      expect(context.conversations[0]).toMatchObject({
        brandId: 'brand-1',
        conversationType: SocialConversationType.COMMENT,
        credentialId: 'th-credential-1',
        externalConversationId: 'reply-1',
        organizationId: 'org-1',
        platform: Platform.THREADS,
        sourceContentId: 'post-9',
        sourceContentTitle: 'Launch day',
        sourceContentUrl: 'https://threads.example/@acme/post/9',
      });
      expect(
        context.messages.map((message) => ({
          body: message.body,
          direction: message.direction,
          externalMessageId: message.externalMessageId,
          organizationId: message.organizationId,
        })),
      ).toEqual([
        {
          body: 'Love this',
          direction: 'inbound',
          externalMessageId: 'reply-1',
          organizationId: 'org-1',
        },
        {
          body: 'Same here',
          direction: 'inbound',
          externalMessageId: 'reply-2',
          organizationId: 'org-1',
        },
      ]);
    });

    it('is idempotent: a second sync of the same replies creates nothing new', async () => {
      const context = createContext();
      seedAccount(context);

      await context.service.ingestThreadsReplies(scope, { limit: 50 });
      const second = await context.service.ingestThreadsReplies(scope, {
        limit: 50,
      });

      expect(second).toEqual({ conversationsCreated: 0, messagesCreated: 0 });
      expect(context.messages).toHaveLength(2);
    });

    it('stores nothing and asks the user to reconnect when the grant lacks reply access', async () => {
      const context = createContext();
      seedAccount(context);
      context.threadsReplyService.listReplies.mockRejectedValue(
        new BadRequestException('Reconnect Threads and grant reply access.'),
      );

      await expect(
        context.service.ingestThreadsReplies(scope, { limit: 50 }),
      ).rejects.toThrow('Reconnect Threads');
      expect(context.messages).toHaveLength(0);
    });

    it('answers a reply with a reply to it from the connected account, and stores the sent reply', async () => {
      const context = createContext();
      seedAccount(context);
      await context.service.ingestThreadsReplies(scope, { limit: 50 });
      const conversationId = context.conversations[0]?.id as string;

      const sent = await context.service.postReply(scope, conversationId, {
        idempotencyKey: 'th-reply',
        text: 'Thank you!',
      });

      expect(context.threadsReplyService.replyTo).toHaveBeenCalledWith(
        'org-1',
        'brand-1',
        'reply-1',
        'Thank you!',
        'th-credential-1',
      );
      expect(sent).toMatchObject({
        body: 'Thank you!',
        direction: 'outbound',
        externalMessageId: 'th-reply-1',
        status: 'sent',
      });
    });
  });

  describe('Facebook Messenger', () => {
    const scope = {
      brandId: 'brand-1',
      organizationId: 'org-1',
      userId: 'user-1',
    };
    const HOUR_MS = 60 * 60 * 1000;

    function seedMessenger(context: TestContext, ageMs: number): void {
      context.prisma.credential.findMany.mockResolvedValue([
        {
          brandId: 'brand-1',
          externalHandle: null,
          externalId: 'page-1',
          externalName: 'Acme Page',
          id: 'fb-credential-1',
          label: 'Acme Page',
          userId: 'user-1',
          username: null,
        },
      ]);
      context.facebookInboxService.listPageComments.mockResolvedValue([]);
      const sentAt = (offsetMs: number) =>
        new Date(Date.now() - ageMs + offsetMs);
      context.facebookInboxService.listMessengerThreads.mockResolvedValue([
        {
          conversationId: 't_100',
          messages: [
            {
              createdAt: sentAt(60_000),
              messageId: 'm_2',
              senderExternalId: 'psid-1',
              senderName: 'Taylor',
              text: 'Following up',
            },
            {
              createdAt: sentAt(0),
              messageId: 'm_1',
              senderExternalId: 'psid-1',
              senderName: 'Taylor',
              text: 'Do you ship to the EU?',
            },
          ],
          participantExternalId: 'psid-1',
          participantName: 'Taylor',
        },
      ]);
    }

    it("leaves the messages of Genfeed's own Page to the agent", async () => {
      const context = createContext();
      seedMessenger(context, HOUR_MS);
      context.settings.MESSENGER_PAGE_ID = 'page-1';

      await context.service.ingestFacebookInbox(scope, { limit: 25 });

      expect(context.messages).toEqual([]);
    });

    it("stores a person's Messenger messages as one DM thread keyed by the Graph conversation id", async () => {
      const context = createContext();
      seedMessenger(context, HOUR_MS);

      const result = await context.service.ingestFacebookInbox(scope, {
        limit: 25,
      });

      expect(result).toEqual({ conversationsCreated: 1, messagesCreated: 2 });
      expect(context.conversations[0]).toMatchObject({
        conversationType: SocialConversationType.DM,
        externalConversationId: 't_100',
        participantExternalId: 'psid-1',
        platform: Platform.FACEBOOK,
        sourceContentId: null,
      });
      expect(context.conversations[0]?.latestMessageText).toBe('Following up');
      expect(context.messages.map((message) => message.direction)).toEqual([
        'inbound',
        'inbound',
      ]);
    });

    it('is idempotent: a second sync of the same thread creates nothing new', async () => {
      const context = createContext();
      seedMessenger(context, HOUR_MS);

      await context.service.ingestFacebookInbox(scope, { limit: 25 });
      const second = await context.service.ingestFacebookInbox(scope, {
        limit: 25,
      });

      expect(second).toEqual({ conversationsCreated: 0, messagesCreated: 0 });
      expect(context.messages).toHaveLength(2);
    });

    it('answers a person inside the 24 hour window and stores the sent message', async () => {
      const context = createContext();
      seedMessenger(context, HOUR_MS);
      await context.service.ingestFacebookInbox(scope, { limit: 25 });
      const conversationId = context.conversations[0]?.id as string;
      expect(context.conversations[0]?.availability).toMatchObject({
        canSendDm: true,
      });

      const sent = await context.service.sendDm(scope, conversationId, {
        idempotencyKey: 'messenger-reply',
        text: 'Yes, we ship to the EU.',
      });

      expect(sent).toMatchObject({
        body: 'Yes, we ship to the EU.',
        direction: 'outbound',
        externalMessageId: 'm_sent_1',
        messageType: 'dm',
        status: 'sent',
      });
      expect(
        context.facebookInboxService.sendMessengerMessage,
      ).toHaveBeenCalledWith(
        'org-1',
        'brand-1',
        'fb-credential-1',
        'psid-1',
        'Yes, we ship to the EU.',
      );
    });

    it('strips tracking parameters from YouTube links in a message', async () => {
      const context = createContext();
      seedMessenger(context, HOUR_MS);
      await context.service.ingestFacebookInbox(scope, { limit: 25 });

      await context.service.sendDm(
        scope,
        context.conversations[0]?.id as string,
        {
          idempotencyKey: 'messenger-link',
          text: 'See https://youtu.be/dQw4w9WgXcQ?utm_source=x',
        },
      );

      expect(
        context.facebookInboxService.sendMessengerMessage.mock.lastCall?.[4],
      ).toBe('See https://www.youtube.com/watch?v=dQw4w9WgXcQ');
    });

    it('refuses a reply once 24 hours have passed since the person last wrote, and says why', async () => {
      const context = createContext();
      seedMessenger(context, 30 * HOUR_MS);
      await context.service.ingestFacebookInbox(scope, { limit: 25 });
      const conversationId = context.conversations[0]?.id as string;

      await expect(
        context.service.sendDm(scope, conversationId, {
          idempotencyKey: 'messenger-stale',
          text: 'Sorry for the wait',
        }),
      ).rejects.toThrow('within 24 hours');
      expect(
        context.facebookInboxService.sendMessengerMessage,
      ).not.toHaveBeenCalled();
    });

    it('stores the comments, then asks the user to reconnect when pages_messaging was not granted', async () => {
      const context = createContext();
      seedMessenger(context, HOUR_MS);
      context.facebookInboxService.listPageComments.mockResolvedValue([
        {
          authorExternalId: 'fb-author-1',
          authorName: 'Taylor',
          commentId: 'page-1_55',
          createdAt: new Date(),
          isFromPage: false,
          postId: 'page-1_9',
          text: 'Love this',
          threadId: 'page-1_55',
        },
      ]);
      context.facebookInboxService.listMessengerThreads.mockRejectedValue(
        new BadRequestException(
          'Reconnect the Meta account and grant pages_messaging.',
        ),
      );

      await expect(
        context.service.ingestFacebookInbox(scope, { limit: 25 }),
      ).rejects.toThrow('grant pages_messaging');
      expect(context.messages).toHaveLength(1);
    });
  });

  describe('ingestInstagramDms', () => {
    function seedSweep(context: TestContext): void {
      context.prisma.credential.findMany.mockResolvedValue([
        {
          brandId: 'brand-1',
          externalHandle: '@studio',
          externalId: 'ig-account-1',
          externalName: 'Studio',
          id: 'credential-1',
          label: 'Studio',
          userId: 'user-1',
          username: 'studio',
        },
      ]);
      context.instagramService.listConversations.mockResolvedValue([
        {
          conversationId: 'ig-thread-1',
          messages: [
            {
              createdAt: new Date('2026-01-01T00:00:00.000Z'),
              messageId: 'ig-dm-1',
              senderExternalId: 'ig-participant-1',
              senderName: 'Taylor',
              senderUsername: 'taylor',
              text: 'Do you ship to the EU?',
            },
            {
              createdAt: new Date('2026-01-01T00:01:00.000Z'),
              messageId: 'ig-dm-2',
              senderExternalId: 'ig-participant-1',
              senderName: 'Taylor',
              senderUsername: 'taylor',
              text: 'Following up',
            },
          ],
          participantExternalId: 'ig-participant-1',
          participantName: 'Taylor',
          participantUsername: 'taylor',
          updatedAt: new Date('2026-01-01T00:01:00.000Z'),
        },
      ]);
    }

    it('keys the thread by the Graph conversation id with no post anchor', async () => {
      const context = createContext();
      seedSweep(context);

      const result = await context.service.ingestInstagramDms(
        { brandId: 'brand-1', organizationId: 'org-1', userId: 'user-1' },
        { limit: 25 },
      );

      expect(result).toEqual({ conversationsCreated: 1, messagesCreated: 2 });
      expect(context.conversations[0]).toMatchObject({
        conversationType: SocialConversationType.DM,
        externalConversationId: 'ig-thread-1',
        participantExternalId: 'ig-participant-1',
        platform: Platform.INSTAGRAM,
        sourceContentId: null,
      });

      // A DM has nothing to reply on publicly, but the participant is known so
      // the DM action stays available.
      expect(context.conversations[0].availability).toMatchObject({
        canPostReply: false,
        canSendDm: true,
      });
    });

    it('is idempotent — a second poll of the same thread creates nothing new', async () => {
      const context = createContext();
      seedSweep(context);
      const scope = {
        brandId: 'brand-1',
        organizationId: 'org-1',
        userId: 'user-1',
      };

      await context.service.ingestInstagramDms(scope, { limit: 25 });

      context.prisma.socialConversation.findFirst.mockClear();
      context.prisma.socialMessage.findFirst.mockClear();

      const second = await context.service.ingestInstagramDms(scope, {
        limit: 25,
      });

      expect(second).toEqual({ conversationsCreated: 0, messagesCreated: 0 });
      expect(context.conversations).toHaveLength(1);
      expect(context.messages).toHaveLength(2);
      // Known messages skip the per-item conversation + message lookups.
      expect(
        context.prisma.socialConversation.findFirst,
      ).not.toHaveBeenCalled();
      expect(context.prisma.socialMessage.findFirst).not.toHaveBeenCalled();
    });

    it('clears the unread badge and bell of a known thread once Instagram reports it read', async () => {
      const context = createContext();
      seedSweep(context);
      const scope = {
        brandId: 'brand-1',
        organizationId: 'org-1',
        userId: 'user-1',
      };
      await context.service.ingestInstagramDms(scope, { limit: 25 });
      const [conversation] = context.conversations;
      Object.assign(conversation, { inboundSequence: 2, unreadCount: 2 });
      context.instagramService.listConversations.mockResolvedValue([
        {
          conversationId: 'ig-thread-1',
          messages: [],
          participantExternalId: 'ig-participant-1',
          unreadCount: 0,
          updatedAt: new Date('2026-01-01T00:01:00.000Z'),
        },
      ]);

      await context.service.ingestInstagramDms(scope, { limit: 25 });

      expect(conversation.unreadCount).toBe(0);
      expect(
        context.socialReplyNotifications.markConversationRepliesRead,
      ).toHaveBeenCalledWith({
        conversationId: conversation.id,
        organizationId: 'org-1',
      });
    });

    it('shows the newest message in the preview when Graph returns newest-first', async () => {
      const context = createContext();
      context.prisma.credential.findMany.mockResolvedValue([
        {
          brandId: 'brand-1',
          externalHandle: '@studio',
          externalId: 'ig-account-1',
          externalName: 'Studio',
          id: 'credential-1',
          label: 'Studio',
          userId: 'user-1',
          username: 'studio',
        },
      ]);
      // The Graph messages edge returns reverse-chronological batches.
      const now = Date.now();
      const t0 = new Date(now - 3 * 60_000);
      const t1 = new Date(now - 2 * 60_000);
      const t2 = new Date(now - 60_000);
      context.instagramService.listConversations.mockResolvedValue([
        {
          conversationId: 'ig-thread-1',
          messages: [
            {
              createdAt: t2,
              messageId: 'ig-dm-3',
              senderExternalId: 'ig-participant-1',
              senderName: 'Taylor',
              senderUsername: 'taylor',
              text: 'Newest message',
            },
            {
              createdAt: t1,
              messageId: 'ig-dm-2',
              senderExternalId: 'ig-participant-1',
              senderName: 'Taylor',
              senderUsername: 'taylor',
              text: 'Middle message',
            },
            {
              createdAt: t0,
              messageId: 'ig-dm-1',
              senderExternalId: 'ig-participant-1',
              senderName: 'Taylor',
              senderUsername: 'taylor',
              text: 'Oldest message',
            },
          ],
          participantExternalId: 'ig-participant-1',
          participantName: 'Taylor',
          participantUsername: 'taylor',
          updatedAt: t2,
        },
      ]);

      const result = await context.service.ingestInstagramDms(
        { brandId: 'brand-1', organizationId: 'org-1', userId: 'user-1' },
        { limit: 25 },
      );

      expect(result).toEqual({ conversationsCreated: 1, messagesCreated: 3 });
      expect(context.conversations[0].latestMessageText).toBe('Newest message');
      expect(context.conversations[0].latestMessageAt).toEqual(t2);
      expect(context.conversations[0].lastInboundAt).toEqual(t2);
      expect(context.conversations[0].unreadCount).toBe(3);
    });
  });

  describe('ingestInboundMessage preview ordering', () => {
    it('does not regress the preview when an older message arrives late', async () => {
      const { conversations, service } = createContext();
      const now = Date.now();
      const newestAt = new Date(now - 60_000);
      const olderAt = new Date(now - 3 * 60_000);
      const base = {
        brandId: 'brand-1',
        conversationType: 'dm',
        externalConversationId: 'thread-1',
        organizationId: 'org-1',
        participantExternalId: 'author-1',
        participantName: 'Taylor',
        platform: 'instagram',
      };

      await service.ingestInboundMessage({
        ...base,
        body: 'Newest message',
        createdAt: newestAt,
        externalMessageId: 'dm-newest',
      });
      await service.ingestInboundMessage({
        ...base,
        body: 'Older message',
        createdAt: olderAt,
        externalMessageId: 'dm-older',
      });

      expect(conversations).toHaveLength(1);
      expect(conversations[0].latestMessageText).toBe('Newest message');
      expect(conversations[0].latestMessageAt).toEqual(newestAt);
      // The unread counter still counts the out-of-order message.
      expect(conversations[0].unreadCount).toBe(2);
    });
  });

  describe('ingestXComments', () => {
    const recordedMentions = [
      {
        authorId: '2244994945',
        authorName: 'Taylor',
        authorUsername: 'taylor',
        conversationId: '1980000000000000001',
        createdAt: new Date('2026-08-01T10:00:00.000Z'),
        inReplyToId: null,
        text: 'Just tried @genfeedai for launch replies',
        tweetId: '1980000000000000001',
      },
      {
        authorId: '783214',
        authorName: 'Jordan',
        authorUsername: 'jordan',
        conversationId: '1970000000000000009',
        createdAt: new Date('2026-08-01T10:05:00.000Z'),
        inReplyToId: '1970000000000000009',
        text: '@genfeedai does this work with LinkedIn too?',
        tweetId: '1980000000000000002',
      },
    ];
    const recordedReplies = [
      {
        authorId: '2244994945',
        authorName: 'Taylor',
        authorUsername: 'taylor',
        conversationId: '1970000000000000100',
        createdAt: new Date('2026-08-01T10:10:00.000Z'),
        inReplyToId: '1970000000000000100',
        text: 'Shipping this week?',
        tweetId: '1980000000000000101',
      },
    ];

    function seedSweep(context: TestContext): void {
      context.credentials.push({
        brandId: 'brand-1',
        externalId: 'brand-user-id',
        grantedScopes: [],
        id: 'credential-x',
        isConnected: true,
        isDeleted: false,
        organizationId: 'org-1',
        platform: CredentialPlatform.TWITTER,
      });
      context.prisma.credential.findMany.mockResolvedValue([
        {
          brandId: 'brand-1',
          externalHandle: '@genfeedai',
          externalId: 'brand-user-id',
          externalName: 'Genfeed',
          id: 'credential-x',
          label: 'X',
          organizationId: 'org-1',
          platform: CredentialPlatform.TWITTER,
          userId: 'user-1',
          username: 'genfeedai',
        },
      ]);
      context.prisma.post.findMany.mockResolvedValue([
        {
          brandId: 'brand-1',
          description: 'Launch tweet',
          externalId: '1970000000000000100',
          id: 'post-x-1',
          label: 'Launch',
          url: 'https://x.com/genfeedai/status/1970000000000000100',
        },
      ]);
      context.twitterService.listMentions.mockResolvedValue(recordedMentions);
      context.twitterService.listPostReplies.mockResolvedValue(recordedReplies);
    }

    it('normalizes recorded mention and reply payloads through ingestInboundMessage', async () => {
      const context = createContext();
      seedSweep(context);

      const result = await context.service.ingestXComments(
        { brandId: 'brand-1', organizationId: 'org-1', userId: 'user-1' },
        { limit: 50 },
      );

      expect(result).toEqual({ conversationsCreated: 3, messagesCreated: 3 });
      expect(context.conversations).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            conversationType: SocialConversationType.COMMENT,
            externalConversationId: '1980000000000000001',
            platform: Platform.TWITTER,
          }),
          expect.objectContaining({
            conversationType: SocialConversationType.COMMENT,
            postId: 'post-x-1',
            sourceContentId: '1970000000000000100',
          }),
        ]),
      );
      expect(context.prisma.credential.findMany).toHaveBeenCalledWith({
        where: expect.objectContaining({
          isConnected: true,
          isDeleted: false,
          organizationId: 'org-1',
          platform: CredentialPlatform.TWITTER,
        }),
      });
    });

    it('is idempotent — a second poll of the same payloads creates nothing new', async () => {
      const context = createContext();
      seedSweep(context);
      const scope = {
        brandId: 'brand-1',
        organizationId: 'org-1',
        userId: 'user-1',
      };

      await context.service.ingestXComments(scope, { limit: 50 });
      const second = await context.service.ingestXComments(scope, {
        limit: 50,
      });

      expect(second).toEqual({ conversationsCreated: 0, messagesCreated: 0 });
      expect(context.messages).toHaveLength(3);
    });

    it('does not ingest when the X account is not connected', async () => {
      const context = createContext();
      context.prisma.credential.findMany.mockResolvedValue([]);

      const result = await context.service.ingestXComments(
        { brandId: 'brand-1', organizationId: 'org-1', userId: 'user-1' },
        { credentialId: 'credential-x' },
      );

      expect(result).toEqual({ conversationsCreated: 0, messagesCreated: 0 });
      expect(context.twitterService.listMentions).not.toHaveBeenCalled();
      expect(context.twitterService.listPostReplies).not.toHaveBeenCalled();
    });

    it('records a rate-limit and keeps the mention cursor for retry', async () => {
      const context = createContext();
      seedSweep(context);
      const scope = {
        brandId: 'brand-1',
        organizationId: 'org-1',
        userId: 'user-1',
      };

      await context.service.ingestXComments(scope, { limit: 50 });
      const cursor = '1980000000000000002';
      const providerError = {
        message: 'Too Many Requests',
        status: 429,
      };
      context.twitterService.listMentions.mockRejectedValue(providerError);

      await expect(
        context.service.ingestXComments(scope, { limit: 50 }),
      ).rejects.toMatchObject({
        cause: providerError,
        cursor,
        isRateLimited: true,
        name: SocialInboxProviderError.name,
      });
      expect(context.twitterService.listMentions).toHaveBeenLastCalledWith(
        'org-1',
        'brand-1',
        { limit: 50, sinceId: cursor },
        'credential-x',
      );
      expect(context.logger.warn).toHaveBeenCalledWith(
        'Social inbox provider poll failed',
        {
          cursor,
          isRateLimited: true,
          platform: Platform.TWITTER,
        },
      );
      expect(context.messages).toHaveLength(3);
    });
  });

  describe('ingestXPostReplies', () => {
    const scope = {
      brandId: 'brand-1',
      organizationId: 'org-1',
      userId: 'user-1',
    };
    const launchPost = {
      brandId: 'brand-1',
      description: 'Launch tweet',
      externalId: '1970000000000000100',
      id: 'post-x-1',
      label: 'Launch',
      url: null,
    };
    const threadReply = {
      authorId: '2244994945',
      authorName: 'Taylor',
      authorUsername: 'taylor',
      // A reply deeper in the thread carries the thread root, not the post.
      conversationId: '1970000000000000001',
      createdAt: new Date('2026-08-01T10:10:00.000Z'),
      inReplyToId: '1970000000000000100',
      text: 'Shipping this week?',
      tweetId: '1980000000000000101',
    };

    function seedCredential(context: TestContext): void {
      context.prisma.credential.findMany.mockResolvedValue([
        {
          brandId: 'brand-1',
          externalHandle: '@genfeedai',
          externalId: 'brand-user-id',
          externalName: 'Genfeed',
          id: 'credential-x',
          label: 'X',
          userId: 'user-1',
          username: 'genfeedai',
        },
      ]);
    }

    it('stores pre-fetched replies under their post without calling X', async () => {
      const context = createContext();
      seedCredential(context);

      const result = await context.service.ingestXPostReplies(scope, {
        credentialId: 'credential-x',
        replies: [{ post: launchPost, reply: threadReply }],
      });

      expect(result).toEqual({
        conversationsCreated: 1,
        createdMessages: [
          {
            conversationId: 'conversation-1',
            externalMessageId: '1980000000000000101',
          },
        ],
        messagesCreated: 1,
      });
      expect(context.conversations).toEqual([
        expect.objectContaining({
          externalConversationId: '1970000000000000100',
          postId: 'post-x-1',
          sourceContentId: '1970000000000000100',
        }),
      ]);
      expect(context.twitterService.listMentions).not.toHaveBeenCalled();
      expect(context.twitterService.listPostReplies).not.toHaveBeenCalled();
    });

    it('reports nothing new when the same replies are ingested again', async () => {
      const context = createContext();
      seedCredential(context);
      const input = {
        credentialId: 'credential-x',
        replies: [{ post: launchPost, reply: threadReply }],
      };

      await context.service.ingestXPostReplies(scope, input);
      const second = await context.service.ingestXPostReplies(scope, input);

      expect(second).toEqual({
        conversationsCreated: 0,
        createdMessages: [],
        messagesCreated: 0,
      });
      expect(context.messages).toHaveLength(1);
    });

    it('drops replies whose post belongs to another brand', async () => {
      const context = createContext();
      seedCredential(context);

      const result = await context.service.ingestXPostReplies(scope, {
        credentialId: 'credential-x',
        replies: [
          { post: { ...launchPost, brandId: 'brand-2' }, reply: threadReply },
        ],
      });

      expect(result.messagesCreated).toBe(0);
      expect(context.messages).toHaveLength(0);
    });
  });

  describe('ingestXDms', () => {
    function seedSweep(context: TestContext): void {
      context.prisma.credential.findMany.mockResolvedValue([
        {
          brandId: 'brand-1',
          externalHandle: '@genfeedai',
          externalId: 'brand-user-id',
          externalName: 'Genfeed',
          id: 'credential-x',
          label: 'X',
          userId: 'user-1',
          username: 'genfeedai',
        },
      ]);
      context.twitterService.listDirectMessages.mockResolvedValue({
        threads: [
          {
            conversationId: 'x-dm-thread-1',
            messages: [
              {
                createdAt: new Date('2026-08-01T11:01:00.000Z'),
                messageId: 'x-dm-2',
                senderId: '2244994945',
                senderName: 'Taylor',
                senderUsername: 'taylor',
                text: 'Following up',
              },
              {
                createdAt: new Date('2026-08-01T11:00:00.000Z'),
                messageId: 'x-dm-1',
                senderId: '2244994945',
                senderName: 'Taylor',
                senderUsername: 'taylor',
                text: 'Can we chat about pricing?',
              },
            ],
            participantExternalId: '2244994945',
            participantName: 'Taylor',
            participantUsername: 'taylor',
          },
        ],
      });
    }

    it('keys DM threads by the X conversation id with no post anchor', async () => {
      const context = createContext();
      seedSweep(context);

      const result = await context.service.ingestXDms(
        { brandId: 'brand-1', organizationId: 'org-1', userId: 'user-1' },
        { limit: 25 },
      );

      expect(result).toEqual({ conversationsCreated: 1, messagesCreated: 2 });
      expect(context.conversations[0]).toMatchObject({
        conversationType: SocialConversationType.DM,
        externalConversationId: 'x-dm-thread-1',
        latestMessageText: 'Following up',
        participantExternalId: '2244994945',
        platform: Platform.TWITTER,
        sourceContentId: null,
      });
      expect(context.conversations[0].availability).toMatchObject({
        canPostReply: false,
        canSendDm: false,
        sendDmReason: TWITTER_DM_REASON,
      });
    });

    it('is idempotent — a second poll of the same DM thread creates nothing new', async () => {
      const context = createContext();
      seedSweep(context);
      const scope = {
        brandId: 'brand-1',
        organizationId: 'org-1',
        userId: 'user-1',
      };

      await context.service.ingestXDms(scope, { limit: 25 });
      const second = await context.service.ingestXDms(scope, { limit: 25 });

      expect(second).toEqual({ conversationsCreated: 0, messagesCreated: 0 });
      expect(context.messages).toHaveLength(2);
    });

    it('pages older DMs with the provider next token, not a stored message id', async () => {
      const context = createContext();
      seedSweep(context);
      context.twitterService.listDirectMessages
        .mockResolvedValueOnce({
          nextToken: 'x-dm-next-1',
          threads: [
            {
              conversationId: 'x-dm-thread-1',
              messages: [
                {
                  createdAt: new Date('2026-08-01T11:01:00.000Z'),
                  messageId: 'x-dm-2',
                  senderId: '2244994945',
                  senderName: 'Taylor',
                  senderUsername: 'taylor',
                  text: 'Following up',
                },
              ],
              participantExternalId: '2244994945',
              participantName: 'Taylor',
              participantUsername: 'taylor',
            },
          ],
        })
        .mockResolvedValueOnce({
          threads: [
            {
              conversationId: 'x-dm-thread-2',
              messages: [
                {
                  createdAt: new Date('2026-08-01T10:00:00.000Z'),
                  messageId: 'x-dm-older',
                  senderId: '783214',
                  senderName: 'Jordan',
                  senderUsername: 'jordan',
                  text: 'Older thread',
                },
              ],
              participantExternalId: '783214',
              participantName: 'Jordan',
              participantUsername: 'jordan',
            },
          ],
        });

      const result = await context.service.ingestXDms(
        { brandId: 'brand-1', organizationId: 'org-1', userId: 'user-1' },
        { limit: 25 },
      );

      expect(result).toEqual({ conversationsCreated: 2, messagesCreated: 2 });
      expect(context.twitterService.listDirectMessages).toHaveBeenNthCalledWith(
        1,
        'org-1',
        'brand-1',
        { limit: 25 },
        'credential-x',
      );
      expect(context.twitterService.listDirectMessages).toHaveBeenNthCalledWith(
        2,
        'org-1',
        'brand-1',
        { limit: 25, paginationToken: 'x-dm-next-1' },
        'credential-x',
      );
      expect(
        context.messages.map((message) => message.externalMessageId),
      ).toEqual(['x-dm-2', 'x-dm-older']);
    });

    it('does not send a stored DM message id as the X pagination token', async () => {
      const context = createContext();
      seedSweep(context);
      const scope = {
        brandId: 'brand-1',
        organizationId: 'org-1',
        userId: 'user-1',
      };

      await context.service.ingestXDms(scope, { limit: 25 });
      context.twitterService.listDirectMessages.mockClear();
      context.twitterService.listDirectMessages.mockResolvedValue({
        threads: [
          {
            conversationId: 'x-dm-thread-1',
            messages: [
              {
                createdAt: new Date('2026-08-01T11:01:00.000Z'),
                messageId: 'x-dm-2',
                senderId: '2244994945',
                senderName: 'Taylor',
                senderUsername: 'taylor',
                text: 'Following up',
              },
            ],
            participantExternalId: '2244994945',
            participantName: 'Taylor',
            participantUsername: 'taylor',
          },
        ],
      });

      await context.service.ingestXDms(scope, { limit: 25 });

      expect(context.twitterService.listDirectMessages).toHaveBeenCalledWith(
        'org-1',
        'brand-1',
        { limit: 25 },
        'credential-x',
      );
      expect(
        context.twitterService.listDirectMessages,
      ).not.toHaveBeenCalledWith(
        'org-1',
        'brand-1',
        expect.objectContaining({ paginationToken: 'x-dm-2' }),
        'credential-x',
      );
    });
  });

  describe('ingestXDms without dm.read', () => {
    const scope = {
      brandId: 'brand-1',
      organizationId: 'org-1',
      userId: 'user-1',
    };
    const xCredential = {
      brandId: 'brand-1',
      externalHandle: '@genfeedai',
      externalId: 'brand-user-id',
      externalName: 'Genfeed',
      label: 'X',
      userId: 'user-1',
    };
    const dmListing = {
      threads: [
        {
          conversationId: 'x-dm-thread-1',
          messages: [
            {
              createdAt: new Date('2026-08-01T11:00:00.000Z'),
              messageId: 'x-dm-1',
              senderId: '2244994945',
              senderName: 'Taylor',
              senderUsername: 'taylor',
              text: 'Can we chat about pricing?',
            },
          ],
          participantExternalId: '2244994945',
          participantName: 'Taylor',
          participantUsername: 'taylor',
        },
      ],
    };

    it('fails with a typed missing-permission reason and never polls X for a grant captured without dm.read', async () => {
      const context = createContext();
      context.prisma.credential.findMany.mockResolvedValue([
        {
          ...xCredential,
          grantedScopes: ['tweet.read', 'tweet.write', 'users.read'],
          grantedScopesCapturedAt: new Date('2026-10-20T00:00:00.000Z'),
          id: 'credential-old-grant',
        },
      ]);

      const error = await context.service
        .ingestXDms(scope, { limit: 25 })
        .catch((caught: unknown) => caught);

      expect(error).toBeInstanceOf(SocialInboxProviderError);
      expect(error).toMatchObject({
        credentialIds: ['credential-old-grant'],
        message: X_DM_RECONNECT_REASON,
        platform: Platform.TWITTER,
        reason: 'missing_permission',
      });
      expect(context.twitterService.listDirectMessages).not.toHaveBeenCalled();
      expect(context.messages).toHaveLength(0);
    });

    it('still ingests accounts that granted dm.read before failing for the rest', async () => {
      const context = createContext();
      context.prisma.credential.findMany.mockResolvedValue([
        {
          ...xCredential,
          grantedScopes: ['dm.read', 'tweet.read', 'tweet.write'],
          grantedScopesCapturedAt: new Date('2026-11-01T00:00:00.000Z'),
          id: 'credential-dm-grant',
        },
        {
          ...xCredential,
          grantedScopes: ['tweet.read', 'tweet.write'],
          grantedScopesCapturedAt: new Date('2026-10-20T00:00:00.000Z'),
          id: 'credential-old-grant',
        },
      ]);
      context.twitterService.listDirectMessages.mockResolvedValue(dmListing);

      await expect(
        context.service.ingestXDms(scope, { limit: 25 }),
      ).rejects.toMatchObject({
        credentialIds: ['credential-old-grant'],
        reason: 'missing_permission',
      });
      expect(
        context.messages.map((message) => message.externalMessageId),
      ).toEqual(['x-dm-1']);
    });

    it('reports an X 403 on a grant from before scope capture as missing permission', async () => {
      const context = createContext();
      context.prisma.credential.findMany.mockResolvedValue([
        {
          ...xCredential,
          grantedScopes: [],
          grantedScopesCapturedAt: null,
          id: 'credential-uncaptured',
        },
      ]);
      context.twitterService.listDirectMessages.mockRejectedValue(
        Object.assign(new Error('Request failed with code 403'), {
          code: 403,
        }),
      );

      await expect(
        context.service.ingestXDms(scope, { limit: 25 }),
      ).rejects.toMatchObject({
        credentialIds: ['credential-uncaptured'],
        message: X_DM_RECONNECT_REASON,
        reason: 'missing_permission',
      });
    });

    it.each([
      {
        code: 402,
        data: { type: 'https://api.x.com/2/problems/credits-depleted' },
      },
      {
        code: 403,
        data: {
          detail: 'Your monthly spend cap has been reached.',
          type: 'https://api.x.com/2/problems/spend-cap-reached',
        },
      },
    ])(
      'reports an out-of-credits X $code as such, not as a missing permission',
      async (providerError) => {
        const context = createContext();
        context.prisma.credential.findMany.mockResolvedValue([xCredential]);
        context.twitterService.listDirectMessages.mockRejectedValue(
          Object.assign(new Error('Request failed'), providerError),
        );

        await expect(
          context.service.ingestXDms(scope, { limit: 25 }),
        ).rejects.toMatchObject({
          isRateLimited: false,
          message: X_CREDITS_DEPLETED_ERROR,
          reason: 'provider_error',
        });
      },
    );

    it('keeps other X failures as provider errors', async () => {
      const context = createContext();
      context.prisma.credential.findMany.mockResolvedValue([
        {
          ...xCredential,
          grantedScopes: [],
          grantedScopesCapturedAt: null,
          id: 'credential-uncaptured',
        },
      ]);
      context.twitterService.listDirectMessages.mockRejectedValue(
        Object.assign(new Error('Internal error'), { code: 500 }),
      );

      await expect(
        context.service.ingestXDms(scope, { limit: 25 }),
      ).rejects.toMatchObject({ reason: 'provider_error' });
    });
  });

  describe('an account removed and connected again', () => {
    const scope = {
      brandId: 'brand-1',
      organizationId: 'org-1',
      userId: 'user-1',
    };

    function addCredential(
      context: TestContext,
      id: string,
      platform: CredentialPlatform,
      overrides: Partial<StoreCredential> = {},
    ): void {
      context.credentials.push({
        brandId: 'brand-1',
        externalId: 'account-1',
        grantedScopes: [],
        id,
        isConnected: true,
        isDeleted: false,
        organizationId: 'org-1',
        platform,
        ...overrides,
      });
    }

    /**
     * `removed` and `current` are the same account before and after a
     * reconnect. The others must never be mistaken for it.
     */
    function seedReconnect(
      context: TestContext,
      platform: CredentialPlatform,
    ): void {
      const gone = { isConnected: false, isDeleted: true };
      addCredential(context, 'removed', platform, gone);
      addCredential(context, 'current', platform);
      addCredential(context, 'other-account', platform, {
        ...gone,
        externalId: 'account-2',
      });
      addCredential(context, 'other-brand', platform, {
        ...gone,
        brandId: 'brand-2',
      });
      addCredential(context, 'other-org', platform, {
        ...gone,
        organizationId: 'org-2',
      });
      addCredential(context, 'unidentified', platform, {
        ...gone,
        externalId: null,
      });
    }

    function seedPosts(context: TestContext, platform: Platform): void {
      for (const credential of context.credentials) {
        context.posts.push({
          brandId: credential.brandId,
          credentialId: credential.id,
          description: 'A post',
          externalId: `content-${credential.id}`,
          id: `post-${credential.id}`,
          isDeleted: false,
          organizationId: credential.organizationId,
          platform,
          source: null,
          status: 'public',
        });
      }
    }

    function ingest(
      service: SocialInboxService,
      platform: Platform,
      overrides: Partial<
        Parameters<SocialInboxService['ingestInboundMessage']>[0]
      > = {},
    ) {
      return service.ingestInboundMessage({
        accountExternalId: 'account-1',
        body: 'Hello',
        brandId: 'brand-1',
        conversationType: SocialConversationType.COMMENT,
        createdAt: new Date(),
        credentialId: 'removed',
        externalConversationId: 'thread-1',
        externalMessageId: 'comment-1',
        externalParentId: 'comment-1',
        organizationId: 'org-1',
        participantExternalId: 'fan-1',
        platform,
        sourceContentId: 'content-removed',
        ...overrides,
      });
    }

    it('imports a YouTube comment on a video published before the reconnect', async () => {
      const context = createContext();
      seedReconnect(context, CredentialPlatform.YOUTUBE);
      seedPosts(context, Platform.YOUTUBE);
      context.youtubeService.listVideoComments.mockImplementation(
        async (_organizationId: string, _brandId: string, videoId: string) => [
          {
            authorChannelId: 'fan-1',
            commentId: `comment-${videoId}`,
            createdAt: new Date(),
            text: 'New comment',
            threadId: `thread-${videoId}`,
          },
        ],
      );

      await context.service.ingestYoutubeComments(scope);

      expect(context.messages.map((message) => message.postId).sort()).toEqual([
        'post-current',
        'post-removed',
      ]);
      // Read with the connection that works now.
      expect(context.messages.map((message) => message.credentialId)).toEqual([
        'current',
        'current',
      ]);
    });

    it('reads comments on earlier Instagram, X and LinkedIn posts too', async () => {
      const instagram = createContext();
      seedReconnect(instagram, CredentialPlatform.INSTAGRAM);
      seedPosts(instagram, Platform.INSTAGRAM);
      instagram.instagramService.listMediaComments.mockResolvedValue([]);
      await instagram.service.ingestInstagramComments(scope);

      const x = createContext();
      seedReconnect(x, CredentialPlatform.TWITTER);
      seedPosts(x, Platform.TWITTER);
      x.twitterService.listMentions.mockResolvedValue([]);
      x.twitterService.listPostReplies.mockResolvedValue([]);
      await x.service.ingestXComments(scope);

      const linkedIn = createContext();
      seedReconnect(linkedIn, CredentialPlatform.LINKEDIN);
      seedPosts(linkedIn, Platform.LINKEDIN);
      linkedIn.linkedInService.listPostComments.mockResolvedValue({
        comments: [],
      });
      await linkedIn.service.ingestLinkedInComments(scope);

      for (const read of [
        instagram.instagramService.listMediaComments,
        x.twitterService.listPostReplies,
        linkedIn.linkedInService.listPostComments,
      ]) {
        const contentIds = read.mock.calls.map((call) =>
          call.find(
            (value) =>
              typeof value === 'string' && value.startsWith('content-'),
          ),
        );
        expect(contentIds.sort()).toEqual([
          'content-current',
          'content-removed',
        ]);
      }
    });

    it('continues an X post from the last reply stored before the reconnect', async () => {
      const context = createContext();
      seedReconnect(context, CredentialPlatform.TWITTER);
      seedPosts(context, Platform.TWITTER);
      await ingest(context.service, Platform.TWITTER, {
        externalMessageId: 'tweet-9',
        postId: 'post-removed',
      });
      context.twitterService.listMentions.mockResolvedValue([]);
      context.twitterService.listPostReplies.mockResolvedValue([]);

      await context.service.ingestXComments(scope);

      const call = context.twitterService.listPostReplies.mock.calls.find(
        (args) => args.includes('content-removed'),
      );
      expect(call?.[3]).toMatchObject({ sinceId: 'tweet-9' });
    });

    it('answers an earlier comment with the current connection', async () => {
      const context = createContext();
      seedReconnect(context, CredentialPlatform.YOUTUBE);
      const inbound = await ingest(context.service, Platform.YOUTUBE);

      await context.service.postReply(scope, inbound.conversationId, {
        idempotencyKey: 'reply',
        text: 'Thanks',
      });

      expect(context.youtubeService.postCommentReply.mock.calls[0]?.[4]).toBe(
        'current',
      );
    });

    it('answers an earlier Instagram DM with the current connection', async () => {
      const context = createContext();
      seedReconnect(context, CredentialPlatform.INSTAGRAM);
      const inbound = await ingest(context.service, Platform.INSTAGRAM, {
        conversationType: SocialConversationType.DM,
      });

      await context.service.sendDm(scope, inbound.conversationId, {
        idempotencyKey: 'dm',
        text: 'Thanks',
      });

      expect(
        context.instagramService.sendDirectMessage.mock.calls[0]?.[4],
      ).toBe('current');
    });

    it.each(['other-account', 'other-brand', 'other-org', 'unidentified'])(
      'never answers a conversation of the removed %s with this account',
      async (credentialId) => {
        const context = createContext();
        seedReconnect(context, CredentialPlatform.YOUTUBE);
        const inbound = await ingest(context.service, Platform.YOUTUBE, {
          credentialId,
        });

        await context.service.postReply(scope, inbound.conversationId, {
          idempotencyKey: 'reply',
          text: 'Thanks',
        });

        expect(context.youtubeService.postCommentReply.mock.calls[0]?.[4]).toBe(
          credentialId,
        );
      },
    );

    it('lists and marks read the earlier conversations of the selected account only', async () => {
      const context = createContext();
      seedReconnect(context, CredentialPlatform.YOUTUBE);
      for (const credentialId of ['removed', 'current', 'other-account']) {
        await ingest(context.service, Platform.YOUTUBE, {
          credentialId,
          externalConversationId: `thread-${credentialId}`,
          externalMessageId: `comment-${credentialId}`,
        });
      }

      const page = await runWithActionOrigin({ origin: ActionOrigin.UI }, () =>
        context.service.listConversations(scope, { credentialId: 'current' }),
      );
      await runWithActionOrigin({ origin: ActionOrigin.UI }, () =>
        context.service.markAllConversationsRead(scope, {
          credentialId: 'current',
        }),
      );

      expect(page.docs.map((item) => item.credentialId).sort()).toEqual([
        'current',
        'removed',
      ]);
      expect(
        context.conversations
          .filter((item) => item.unreadCount > 0)
          .map((item) => item.credentialId),
      ).toEqual(['other-account']);
    });

    it('does not answer a commenter again because the account was reconnected', async () => {
      const context = createContext();
      seedReconnect(context, CredentialPlatform.YOUTUBE);
      const before = await ingest(context.service, Platform.YOUTUBE);
      const after = await ingest(context.service, Platform.YOUTUBE, {
        credentialId: 'current',
        externalConversationId: 'thread-2',
        externalMessageId: 'comment-2',
      });
      const answer = (conversationId: string, run: string) =>
        runWithActionOrigin({ origin: ActionOrigin.WORKFLOW }, () =>
          context.service.postWorkflowReply(scope, conversationId, {
            idempotencyKey: `workflow:${run}:reply`,
            isAutoSendEnabled: true,
            text: 'Here is the guide',
            workflowRunId: run,
          }),
        );

      await answer(before.conversationId, 'run-1');
      const repeat = await answer(after.conversationId, 'run-2');

      expect(repeat).toEqual({ reason: 'already_replied', status: 'skipped' });
      const [first, second] =
        context.cacheService.acquireOwnedClaim.mock.calls.map(([key]) => key);
      expect(second).toBe(first);
    });

    it('keeps the reply claims of two brands on the same account apart', async () => {
      const context = createContext();
      seedReconnect(context, CredentialPlatform.YOUTUBE);
      addCredential(context, 'second-brand', CredentialPlatform.YOUTUBE, {
        brandId: 'brand-2',
      });
      const inbounds = [
        await ingest(context.service, Platform.YOUTUBE, {
          credentialId: 'current',
        }),
        await ingest(context.service, Platform.YOUTUBE, {
          brandId: 'brand-2',
          credentialId: 'second-brand',
          externalConversationId: 'thread-2',
          externalMessageId: 'comment-2',
        }),
      ];

      for (const [index, inbound] of inbounds.entries()) {
        await runWithActionOrigin({ origin: ActionOrigin.WORKFLOW }, () =>
          context.service.postWorkflowReply(
            { ...scope, brandId: `brand-${index + 1}` },
            inbound.conversationId,
            {
              idempotencyKey: `workflow:run-${index}:reply`,
              isAutoSendEnabled: true,
              text: 'Here is the guide',
              workflowRunId: `run-${index}`,
            },
          ),
        );
      }

      const [first, second] =
        context.cacheService.acquireOwnedClaim.mock.calls.map(([key]) => key);
      expect(second).not.toBe(first);
    });
  });

  describe('workflow comment replies', () => {
    const scope = {
      brandId: 'brand-1',
      organizationId: 'org-1',
      userId: 'user-1',
    };

    function ingestComment(
      service: SocialInboxService,
      overrides: {
        commentId?: string;
        participantExternalId?: string;
        platform?: string;
        sourceContentId?: string;
      } = {},
    ) {
      const commentId = overrides.commentId ?? 'comment-1';
      return service.ingestInboundMessage({
        body: 'GTM please',
        brandId: 'brand-1',
        conversationType: 'comment',
        credentialId: 'credential-1',
        externalConversationId: `thread-${commentId}`,
        externalMessageId: commentId,
        externalParentId: commentId,
        organizationId: 'org-1',
        participantExternalId: overrides.participantExternalId ?? 'fan-1',
        platform: overrides.platform ?? Platform.INSTAGRAM,
        sourceContentId: overrides.sourceContentId ?? 'video-1',
        sourceContentUrl: 'https://instagram.com/p/video-1',
      });
    }

    const reply = (overrides: Partial<SocialWorkflowReplyInput> = {}) => ({
      idempotencyKey: 'workflow:run-1:reply',
      isAutoSendEnabled: true,
      text: 'Here is the guide: https://genfeed.ai/gtm',
      workflowRunId: 'run-1',
      ...overrides,
    });

    function replyAsWorkflow(
      service: SocialInboxService,
      conversationId: string,
      input: SocialWorkflowReplyInput,
    ) {
      return runWithActionOrigin({ origin: ActionOrigin.WORKFLOW }, () =>
        service.postWorkflowReply(scope, conversationId, input),
      );
    }

    it('leaves a YouTube reply as a draft with Auto-send on, and sends it once a member approves it', async () => {
      const { service, youtubeService } = createContext();
      const inbound = await ingestComment(service, {
        platform: Platform.YOUTUBE,
      });

      const result = await replyAsWorkflow(
        service,
        inbound.conversationId,
        reply(),
      );

      expect(result).toMatchObject({
        message: { status: 'draft', workflowRunId: 'run-1' },
        reason: 'youtube_needs_approval',
        status: 'drafted',
      });
      expect(youtubeService.postCommentReply).not.toHaveBeenCalled();

      const draftId = result.message?.id ?? '';
      await expect(
        runWithActionOrigin({ origin: ActionOrigin.WORKFLOW }, () =>
          service.approveDraft(scope, inbound.conversationId, draftId),
        ),
      ).rejects.toBeInstanceOf(YoutubeMemberApprovalRequiredException);
      expect(youtubeService.postCommentReply).not.toHaveBeenCalled();

      const sent = await runWithActionOrigin({ origin: ActionOrigin.UI }, () =>
        service.approveDraft(scope, inbound.conversationId, draftId),
      );
      expect(sent.status).toBe('sent');
      expect(youtubeService.postCommentReply).toHaveBeenCalledOnce();
    });

    it('sends an Instagram reply right away with Auto-send on', async () => {
      const { instagramService, service } = createContext();
      const inbound = await ingestComment(service);

      const result = await replyAsWorkflow(
        service,
        inbound.conversationId,
        reply(),
      );

      expect(result.status).toBe('sent');
      expect(result.message).toMatchObject({
        direction: 'outbound',
        status: 'sent',
        workflowRunId: 'run-1',
      });
      expect(instagramService.replyToComment).toHaveBeenCalledOnce();
    });

    describe('hosted', () => {
      beforeEach(() => {
        runtime.cloud = true;
      });
      afterEach(() => {
        runtime.cloud = false;
      });

      function asMember(
        context: ReturnType<typeof createContext>,
        brandIds: string[],
      ) {
        context.prisma.member.findFirst.mockResolvedValue({
          brands: brandIds.map((id) => ({ id })),
          role: { key: MemberRole.CREATOR },
        });
      }

      it('sends for a run whose person is assigned the brand', async () => {
        const context = createContext();
        asMember(context, ['brand-1']);
        const inbound = await ingestComment(context.service);

        const result = await replyAsWorkflow(
          context.service,
          inbound.conversationId,
          reply(),
        );

        expect(result.status).toBe('sent');
        expect(context.instagramService.replyToComment).toHaveBeenCalledOnce();
      });

      it('sends nothing for a run whose person is not assigned the brand', async () => {
        const context = createContext();
        asMember(context, ['brand-2']);
        const inbound = await ingestComment(context.service);

        await expect(
          replyAsWorkflow(context.service, inbound.conversationId, reply()),
        ).rejects.toThrow(ForbiddenException);
        expect(context.instagramService.replyToComment).not.toHaveBeenCalled();
      });
    });

    it('drafts the reply when Auto-send is off', async () => {
      const { instagramService, service } = createContext();
      const inbound = await ingestComment(service);

      const result = await replyAsWorkflow(
        service,
        inbound.conversationId,
        reply({ isAutoSendEnabled: false }),
      );

      expect(result).toMatchObject({
        reason: 'auto_send_off',
        status: 'drafted',
      });
      expect(instagramService.replyToComment).not.toHaveBeenCalled();
    });

    it('answers a commenter once per post, across their comments', async () => {
      const { service, instagramService } = createContext();
      const first = await ingestComment(service, { commentId: 'comment-1' });
      const second = await ingestComment(service, { commentId: 'comment-2' });

      await replyAsWorkflow(service, first.conversationId, reply());
      const repeat = await replyAsWorkflow(
        service,
        second.conversationId,
        reply({
          idempotencyKey: 'workflow:run-2:reply',
          workflowRunId: 'run-2',
        }),
      );

      expect(repeat).toEqual({ reason: 'already_replied', status: 'skipped' });
      expect(instagramService.replyToComment).toHaveBeenCalledOnce();
    });

    it('checks earlier answers with one bounded query through the conversation relation', async () => {
      const { prisma, service, instagramService } = createContext();
      const first = await ingestComment(service, { commentId: 'comment-1' });
      await replyAsWorkflow(service, first.conversationId, reply());
      for (const commentId of ['comment-2', 'comment-3', 'comment-4']) {
        await ingestComment(service, { commentId });
      }
      const latest = await ingestComment(service, { commentId: 'comment-5' });
      prisma.socialConversation.findMany.mockClear();
      prisma.socialMessage.findMany.mockClear();

      const repeat = await replyAsWorkflow(
        service,
        latest.conversationId,
        reply({ idempotencyKey: 'workflow:run-5:reply' }),
      );

      expect(repeat).toEqual({ reason: 'already_replied', status: 'skipped' });
      expect(instagramService.replyToComment).toHaveBeenCalledOnce();
      expect(prisma.socialConversation.findMany).not.toHaveBeenCalled();
      expect(prisma.socialMessage.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          take: 2,
          where: expect.objectContaining({
            conversation: expect.objectContaining({
              isDeleted: false,
              organizationId: 'org-1',
              participantExternalId: expect.any(String),
              sourceContentId: expect.any(String),
            }),
            direction: 'outbound',
            isDeleted: false,
            organizationId: 'org-1',
          }),
        }),
      );
    });

    it('still answers the same commenter on another post, and another commenter on this one', async () => {
      const { service, instagramService } = createContext();
      const first = await ingestComment(service, { commentId: 'comment-1' });
      const otherPost = await ingestComment(service, {
        commentId: 'comment-2',
        sourceContentId: 'video-2',
      });
      const otherFan = await ingestComment(service, {
        commentId: 'comment-3',
        participantExternalId: 'fan-2',
      });

      await replyAsWorkflow(service, first.conversationId, reply());
      const results = [
        await replyAsWorkflow(
          service,
          otherPost.conversationId,
          reply({ idempotencyKey: 'workflow:run-2:reply' }),
        ),
        await replyAsWorkflow(
          service,
          otherFan.conversationId,
          reply({ idempotencyKey: 'workflow:run-3:reply' }),
        ),
      ];

      expect(results.map((result) => result.status)).toEqual(['sent', 'sent']);
      expect(instagramService.replyToComment).toHaveBeenCalledTimes(3);
    });

    it('lets a retry of the same step finish instead of skipping it', async () => {
      const { service, instagramService } = createContext();
      const inbound = await ingestComment(service);

      await replyAsWorkflow(service, inbound.conversationId, reply());
      const retry = await replyAsWorkflow(
        service,
        inbound.conversationId,
        reply(),
      );

      expect(retry.status).toBe('sent');
      expect(instagramService.replyToComment).toHaveBeenCalledOnce();
    });

    it('skips a reply while another step holds the commenter claim', async () => {
      const { cacheService, service, instagramService } = createContext();
      const inbound = await ingestComment(service);
      cacheService.acquireOwnedClaim.mockResolvedValueOnce('duplicate');

      const result = await replyAsWorkflow(
        service,
        inbound.conversationId,
        reply(),
      );

      expect(result).toEqual({
        reason: 'reply_in_progress',
        status: 'skipped',
      });
      expect(instagramService.replyToComment).not.toHaveBeenCalled();
      expect(cacheService.releaseOwnedClaim).not.toHaveBeenCalled();
    });

    it('releases the claim it took, even when the send fails', async () => {
      const { cacheService, service, instagramService } = createContext();
      const inbound = await ingestComment(service);
      instagramService.replyToComment.mockRejectedValueOnce(
        new Error('quota exceeded'),
      );

      await expect(
        replyAsWorkflow(service, inbound.conversationId, reply()),
      ).rejects.toThrow();
      expect(cacheService.releaseOwnedClaim).toHaveBeenCalledOnce();
    });

    it('finds the conversation a YouTube comment was filed in, only for its tenant', async () => {
      const { service } = createContext();
      const inbound = await ingestComment(service, {
        commentId: 'comment-9',
        platform: Platform.YOUTUBE,
      });

      await expect(
        service.findCommentConversationId(scope, Platform.YOUTUBE, 'comment-9'),
      ).resolves.toBe(inbound.conversationId);
      await expect(
        service.findCommentConversationId(
          { ...scope, organizationId: 'org-2' },
          Platform.YOUTUBE,
          'comment-9',
        ),
      ).resolves.toBeNull();
    });
  });

  describe('ingestLinkedInComments', () => {
    const recordedComments = [
      {
        authorExternalId: 'urn:li:person:abc',
        authorName: 'Taylor',
        commentId: 'urn:li:comment:(urn:li:activity:123,456)',
        createdAt: new Date('2026-08-01T10:00:00.000Z'),
        replyToUrn: 'urn:li:comment:(urn:li:activity:123,456)',
        text: 'Congrats on the launch',
        threadId: 'urn:li:comment:(urn:li:activity:123,456)',
      },
      {
        authorExternalId: 'urn:li:person:def',
        authorName: 'Jordan',
        commentId: 'urn:li:comment:(urn:li:activity:123,789)',
        createdAt: new Date('2026-08-01T10:01:00.000Z'),
        replyToUrn: 'urn:li:comment:(urn:li:activity:123,456)',
        text: 'When is the waitlist open?',
        threadId: 'urn:li:comment:(urn:li:activity:123,456)',
      },
    ];

    function seedSweep(context: TestContext): void {
      context.prisma.credential.findMany.mockResolvedValue([
        {
          brandId: 'brand-1',
          externalHandle: 'genfeed',
          externalId: 'urn:li:person:brand',
          externalName: 'Genfeed',
          id: 'credential-li',
          label: 'LinkedIn',
          userId: 'user-1',
          username: 'genfeed',
        },
      ]);
      context.prisma.post.findMany.mockResolvedValue([
        {
          brandId: 'brand-1',
          description: 'Launch post',
          externalId: 'urn:li:share:123',
          id: 'post-li-1',
          label: 'Launch',
          url: 'https://www.linkedin.com/feed/update/urn:li:share:123',
        },
      ]);
      context.linkedInService.listPostComments.mockResolvedValue({
        comments: recordedComments,
      });
    }

    it('keeps the whole text of an unlabelled post as the excerpt', async () => {
      const context = createContext();
      seedSweep(context);
      const description = 'word '.repeat(60).trim();
      context.prisma.post.findMany.mockResolvedValue([
        {
          brandId: 'brand-1',
          description,
          externalId: 'urn:li:share:123',
          id: 'post-long',
          label: null,
          url: null,
        },
      ]);

      await context.service.ingestLinkedInComments(
        { brandId: 'brand-1', organizationId: 'org-1', userId: 'user-1' },
        { limit: 50 },
      );

      expect(context.conversations[0]?.sourceContentTitle).toBe(description);
    });

    it('normalizes recorded LinkedIn comments through the shared ingest path', async () => {
      const context = createContext();
      seedSweep(context);

      const result = await context.service.ingestLinkedInComments(
        { brandId: 'brand-1', organizationId: 'org-1', userId: 'user-1' },
        { limit: 50 },
      );

      expect(result).toEqual({ conversationsCreated: 1, messagesCreated: 2 });
      expect(context.conversations[0]).toMatchObject({
        conversationType: SocialConversationType.COMMENT,
        externalConversationId: 'urn:li:comment:(urn:li:activity:123,456)',
        platform: Platform.LINKEDIN,
        postId: 'post-li-1',
        sourceContentId: 'urn:li:share:123',
      });
      expect(context.prisma.credential.findMany).toHaveBeenCalledWith({
        where: expect.objectContaining({
          isConnected: true,
          organizationId: 'org-1',
          platform: CredentialPlatform.LINKEDIN,
        }),
      });
    });

    it('is idempotent — a second poll of the same comments creates nothing new', async () => {
      const context = createContext();
      seedSweep(context);
      const scope = {
        brandId: 'brand-1',
        organizationId: 'org-1',
        userId: 'user-1',
      };

      await context.service.ingestLinkedInComments(scope, { limit: 50 });
      const second = await context.service.ingestLinkedInComments(scope, {
        limit: 50,
      });

      expect(second).toEqual({ conversationsCreated: 0, messagesCreated: 0 });
      expect(context.messages).toHaveLength(2);
    });

    it('replies under the top-level comment as the account that synced it', async () => {
      const context = createContext();
      seedSweep(context);
      const scope = {
        brandId: 'brand-1',
        organizationId: 'org-1',
        userId: 'user-1',
      };
      await context.service.ingestLinkedInComments(scope, { limit: 50 });

      const sent = await context.service.postReply(
        scope,
        context.conversations[0].id,
        { idempotencyKey: 'li-reply', text: 'Waitlist opens Monday' },
      );

      expect(context.conversations[0].externalParentId).toBe(
        'urn:li:comment:(urn:li:activity:123,456)',
      );
      expect(context.linkedInService.replyToComment).toHaveBeenCalledWith(
        'org-1',
        'brand-1',
        'urn:li:comment:(urn:li:activity:123,456)',
        'Waitlist opens Monday',
        'credential-li',
      );
      expect(sent).toMatchObject({
        externalMessageId: 'urn:li:comment:(urn:li:activity:1,99)',
        status: 'sent',
      });
    });

    it('refuses to reply on a thread synced with a bare comment id', async () => {
      const context = createContext();
      const inbound = await context.service.ingestInboundMessage({
        body: 'Old comment',
        brandId: 'brand-1',
        conversationType: SocialConversationType.COMMENT,
        credentialId: 'credential-li',
        externalConversationId: 'li-thread-old',
        externalMessageId: '456',
        externalParentId: '456',
        organizationId: 'org-1',
        platform: Platform.LINKEDIN,
        sourceContentId: 'urn:li:share:123',
      });

      await expect(
        context.service.postReply(
          { brandId: 'brand-1', organizationId: 'org-1', userId: 'user-1' },
          inbound.conversationId,
          { idempotencyKey: 'li-old', text: 'Hi' },
        ),
      ).rejects.toThrow('LinkedIn reply requires the full comment URN');
      expect(context.linkedInService.replyToComment).not.toHaveBeenCalled();
    });

    it('does not ingest from an unconnected LinkedIn account', async () => {
      const context = createContext();
      context.prisma.credential.findMany.mockResolvedValue([]);

      const result = await context.service.ingestLinkedInComments({
        brandId: 'brand-1',
        organizationId: 'org-1',
      });

      expect(result).toEqual({ conversationsCreated: 0, messagesCreated: 0 });
      expect(context.linkedInService.listPostComments).not.toHaveBeenCalled();
    });

    it('says which page LinkedIn rate-limited', async () => {
      const context = createContext();
      seedSweep(context);
      const scope = {
        brandId: 'brand-1',
        organizationId: 'org-1',
        userId: 'user-1',
      };

      await context.service.ingestLinkedInComments(scope, { limit: 50 });
      context.linkedInService.listPostComments.mockRejectedValue({
        message: 'Rate limit exceeded',
        status: 429,
      });

      await expect(
        context.service.ingestLinkedInComments(scope, { limit: 50 }),
      ).rejects.toMatchObject({
        cursor: '0',
        isRateLimited: true,
      });
      expect(context.linkedInService.listPostComments).toHaveBeenLastCalledWith(
        'org-1',
        'brand-1',
        'urn:li:share:123',
        { limit: 50, start: 0 },
        'credential-li',
      );
      expect(context.messages).toHaveLength(2);
    });
  });

  describe('ingestLinkedInDms', () => {
    it('does not ingest when the connected-account path has no mailbox scope', async () => {
      const context = createContext();
      context.prisma.credential.findMany.mockResolvedValue([
        {
          brandId: 'brand-1',
          id: 'credential-li',
          userId: 'user-1',
        },
      ]);
      context.linkedInService.listDirectMessages.mockResolvedValue({
        isPermitted: false,
        reason: 'LinkedIn messaging is not available on the connected account',
        threads: [
          {
            conversationId: 'should-not-ingest',
            messages: [
              {
                createdAt: new Date(),
                messageId: 'li-dm-1',
                text: 'secret',
              },
            ],
          },
        ],
      });

      const result = await context.service.ingestLinkedInDms({
        brandId: 'brand-1',
        organizationId: 'org-1',
      });

      expect(result).toEqual({ conversationsCreated: 0, messagesCreated: 0 });
      expect(context.messages).toHaveLength(0);
    });

    it('reports an unimplemented mailbox grant instead of a successful empty ingest', async () => {
      const context = createContext();
      context.prisma.credential.findMany.mockResolvedValue([
        {
          brandId: 'brand-1',
          id: 'credential-li',
          userId: 'user-1',
        },
      ]);
      context.linkedInService.listDirectMessages.mockResolvedValue({
        isImplemented: false,
        isPermitted: true,
        reason: 'LinkedIn mailbox ingestion is not implemented',
        threads: [],
      });

      await expect(
        context.service.ingestLinkedInDms({
          brandId: 'brand-1',
          organizationId: 'org-1',
        }),
      ).rejects.toMatchObject({
        name: SocialInboxProviderError.name,
        platform: Platform.LINKEDIN,
      });
      expect(context.messages).toHaveLength(0);
    });
  });
});
