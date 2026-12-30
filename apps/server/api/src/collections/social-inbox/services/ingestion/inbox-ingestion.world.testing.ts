import type { InboundSocialMessageInput } from '@api/collections/social-inbox/services/social-inbox.types';
import { SocialInboxIngestionService } from '@api/collections/social-inbox/services/social-inbox-ingestion.service';
import { SocialInboxRealtimeService } from '@api/collections/social-inbox/services/social-inbox-realtime.service';
import { WorkflowExecutionQueueService } from '@api/collections/workflows/services/workflow-execution-queue.service';
import type { TriggerEvent } from '@api/collections/workflows/services/workflow-executor.types';
import type { NotificationsPublisherService } from '@api/services/notifications/publisher/notifications-publisher.service';
import {
  createInMemoryPrisma,
  createInMemoryTables,
  type Row,
} from '@api/shared/testing/in-memory-tables';
import { createMockLogger } from '@libs/logger/logger.mock';
import { asPrismaService } from '@libs/prisma/prisma.mock';

export const INBOX_NOW = new Date('2026-10-01T10:05:00Z');

/** A YouTube comment by a stranger, five minutes before `INBOX_NOW`. */
export const INBOUND_COMMENT: InboundSocialMessageInput = {
  accountExternalId: 'account-1',
  body: '<p>Hello world</p>',
  brandId: 'brand-1',
  conversationType: 'comment',
  createdAt: new Date('2026-10-01T10:00:00Z'),
  credentialId: 'credential-1',
  externalConversationId: 'thread-1',
  externalMessageId: 'comment-1',
  externalParentId: 'parent-1',
  organizationId: 'org-1',
  participantExternalId: 'author-1',
  participantHandle: 'author',
  platform: ' YouTube ',
  sourceContentId: 'video-1',
  sourceContentUrl: 'https://example.com/video-1',
  userId: 'user-1',
};

type QueueArgs = ConstructorParameters<typeof WorkflowExecutionQueueService>;
type IngestionArgs = ConstructorParameters<typeof SocialInboxIngestionService>;

/** The unique indexes of messages and threads; `index` names the last one. */
const externalKeys = (externalId: string, index: string, received: Row) => [
  { columns: ['organizationId', 'brandId', 'platform', externalId] },
  {
    columns: ['organizationId', 'platform', externalId],
    where: { brandId: null },
  },
  {
    columns: ['organizationId', 'platform', externalId],
    index,
    where: received,
  },
];

/** The real inbox ingestion and workflow queue, on in-memory tables and jobs. */
export function createInboxWorld() {
  const tables = createInMemoryTables({
    defaults: {
      socialConversation: {
        automationState: 'manual',
        inboundSequence: 0,
        isInboxVisible: true,
        metadata: {},
        status: 'open',
        unreadCount: 0,
      },
      socialMessage: { isInboxVisible: true, metadata: {} },
    },
    relations: {
      socialMessage: {
        credential: { from: 'credentialId', table: 'credential', to: 'id' },
      },
    },
    unique: {
      socialConversation: externalKeys(
        'externalConversationId',
        'social_conversations_inbox_external_key',
        {
          isInboxVisible: true,
        },
      ),
      socialMessage: externalKeys(
        'externalMessageId',
        'social_messages_inbound_external_key',
        {
          direction: 'inbound',
        },
      ),
    },
  });
  const world = {
    /** Runs once, just before the next query of that name; throw to fail it. */
    before: new Map<string, () => void>(),
    hasWorkflowQueue: true,
    /** Workflow starts handed to the queue, repeated ones included. */
    jobs: [] as { event: TriggerEvent; jobId: string }[],
    /** What open inboxes were told, with the jobs queued by then. */
    notices: [] as { jobs: number; path: string; payload: unknown }[],
    /** Runs while a job is added; throw to make the queue refuse it. */
    onAdd: () => {},
  };
  const prisma = asPrismaService(
    createInMemoryPrisma(tables, {
      onQuery: (statement) => {
        const hook = world.before.get(statement);
        world.before.delete(statement);
        hook?.();
      },
    }) as object,
  );
  const otherQueue = {} as unknown as QueueArgs[0];
  const queue = new WorkflowExecutionQueueService(
    {
      add: async (
        _name: string,
        { triggerEvent }: { triggerEvent: TriggerEvent },
        { jobId }: { jobId: string },
      ) => {
        world.onAdd();
        world.jobs.push({ event: triggerEvent, jobId });
        return { id: jobId };
      },
    } as unknown as QueueArgs[0],
    otherQueue,
    otherQueue,
    otherQueue,
    otherQueue,
    createMockLogger(),
    {} as unknown as QueueArgs[6],
  );
  const realtime = new SocialInboxRealtimeService({
    emit: async (path: string, payload: unknown) => {
      world.notices.push({ jobs: world.jobs.length, path, payload });
    },
  } as unknown as NotificationsPublisherService);
  const service = new SocialInboxIngestionService(
    prisma,
    {} as unknown as IngestionArgs[1],
    {} as unknown as IngestionArgs[2],
    {} as unknown as IngestionArgs[3],
    {} as unknown as IngestionArgs[4],
    realtime,
    {
      get: () => {
        if (!world.hasWorkflowQueue) throw new Error('Unknown provider');
        return queue;
      },
    } as unknown as IngestionArgs[6],
    {} as unknown as IngestionArgs[7],
    {} as unknown as IngestionArgs[8],
  );

  return Object.assign(world, {
    connect: (account: Row) =>
      tables.insert('credential', {
        externalHandle: null,
        externalId: null,
        isConnected: true,
        organizationId: 'org-1',
        platform: 'YOUTUBE',
        username: null,
        ...account,
      }),
    conversations: tables.table('socialConversation'),
    messages: tables.table('socialMessage'),
    prisma,
    queue,
    receive: (changes: Partial<InboundSocialMessageInput> = {}) =>
      service.ingestInboundMessage({ ...INBOUND_COMMENT, ...changes }),
    /** A message and its thread, stored before the test begins. */
    store: (message: Row, conversation: Row = {}) => {
      const thread = tables.insert('socialConversation', {
        brandId: 'brand-1',
        externalConversationId: 'thread-1',
        organizationId: 'org-1',
        platform: 'youtube',
        ...conversation,
      });
      return tables.insert('socialMessage', {
        body: 'Stored first',
        brandId: 'brand-1',
        conversationId: thread.id,
        direction: 'inbound',
        externalMessageId: 'comment-1',
        organizationId: 'org-1',
        platform: 'youtube',
        ...message,
      });
    },
  });
}
