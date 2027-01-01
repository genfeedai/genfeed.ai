import type { CredentialCryptoService } from '@api/collections/credentials/services/credential-crypto.service';
import { AgentReportAccessService } from '@api/services/agent-reports/agent-report-access.service';
import { AgentReportDeliveryService } from '@api/services/agent-reports/agent-report-delivery.service';
import type { CacheService } from '@api/services/cache/cache.service';
import { EmailMediaUrlService } from '@api/services/email-media/email-media-url.service';
import type { FilesClientService } from '@api/services/files-microservice/client/files-client.service';
import type { MediaUrlService } from '@api/services/media-urls/media-url.service';
import type { AgentWakeDeliveryService } from '@api/services/notifications/agent-wake/agent-wake-delivery.service';
import type { NotificationInboxService } from '@api/services/notifications/inbox/notification-inbox.service';
import type { NotificationsService } from '@api/services/notifications/notifications.service';
import { PushDevicesService } from '@api/services/notifications/push-devices/push-devices.service';
import { PushDeliveryService } from '@api/services/notifications/workflow-notifications/push-delivery.service';
import { WorkflowNotificationDeliveryService } from '@api/services/notifications/workflow-notifications/workflow-notification-delivery.service';
import type { WorkflowNotificationQueueService } from '@api/services/notifications/workflow-notifications/workflow-notification-queue.service';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import {
  createInMemoryPrisma,
  createInMemoryTables,
  type Row,
} from '@api/shared/testing/in-memory-tables';
import type { ConfigService } from '@libs/config/config.service';
import { createMockLogger } from '@libs/logger/logger.mock';
import type { HttpService } from '@nestjs/axios';
import { of, throwError } from 'rxjs';

export const ORG = 'org-1';
export const OTHER_ORG = 'org-2';
export const USER = 'user-1';
export const BRAND = 'brand-1';
export const APP_URL = 'https://app.example.com';

export const workflowPayload = (overrides: Row = {}): Row => ({
  error: null,
  executionId: 'execution-1',
  status: 'completed',
  trigger: 'agent',
  version: 1,
  workflowId: 'workflow-1',
  workflowLabel: 'Daily Posts',
  ...overrides,
});

/**
 * One member of one organization and the real delivery service over in-memory
 * tables. The mail, message, push and chat providers, and the queue, record.
 */
export function createNotificationWorld() {
  /** Statements that fail, as `credential.findFirst`. */
  const failingQueries = new Set<string>();
  const tables = createInMemoryTables({
    defaults: {
      notificationDelivery: {
        attemptCount: 0,
        channel: 'email',
        deliveredAt: null,
        destination: null,
        eventId: 'event-1',
        idempotencyKey: 'key-1',
        lastError: null,
        lockedAt: null,
        message: null,
        organizationId: ORG,
        providerMessageId: null,
        skippedAt: null,
        status: 'pending',
        topic: 'workflow.status',
        userId: USER,
      },
    },
    relations: {
      agentStrategy: {
        brand: { from: 'brandId', table: 'brand', to: 'id' },
      },
      brand: {
        members: {
          from: 'id',
          isMany: true,
          table: 'member',
          to: 'assignedBrandId',
        },
      },
      credential: {
        brand: { from: 'brandId', table: 'brand', to: 'id' },
        organization: {
          from: 'organizationId',
          table: 'organization',
          to: 'id',
        },
      },
      member: {
        brands: {
          from: 'assignedBrandId',
          isMany: true,
          table: 'brand',
          to: 'id',
        },
        organization: {
          from: 'organizationId',
          table: 'organization',
          to: 'id',
        },
        role: { from: 'roleId', table: 'role', to: 'id' },
        user: { from: 'userId', table: 'user', to: 'id' },
      },
      notificationDelivery: {
        event: { from: 'eventId', table: 'notificationEvent', to: 'id' },
        user: { from: 'userId', table: 'user', to: 'id' },
      },
      post: {
        brand: { from: 'brandId', table: 'brand', to: 'id' },
        organization: {
          from: 'organizationId',
          table: 'organization',
          to: 'id',
        },
      },
    },
  });
  const prisma = createInMemoryPrisma(tables, {
    onQuery: (statement) => {
      if (failingQueries.has(statement))
        throw new Error(`${statement} is unavailable`);
    },
  }) as PrismaService;

  for (const [id, slug] of [
    [ORG, 'acme'],
    [OTHER_ORG, 'globex'],
  ])
    tables.insert('organization', { id, slug });
  tables.insert('brand', { id: BRAND, organizationId: ORG, slug: 'genfeed' });
  for (const key of ['owner', 'admin', 'member'])
    tables.insert('role', { id: key, key });
  tables.insert('user', { email: 'member@example.com', id: USER });
  tables.insert('member', {
    assignedBrandId: null,
    id: 'member-1',
    isActive: true,
    organizationId: ORG,
    roleId: 'owner',
    userId: USER,
  });

  const emails: Row[] = [];
  const messages: Row[] = [];
  const pushes: Row[] = [];
  const chatPosts: { body: Row; url: string }[] = [];
  const queued: string[] = [];
  const logger = createMockLogger();
  /** What each outside party answers next: set an error to make it fail. */
  const outside: {
    chatFails: boolean;
    emailError?: Error;
    messageError?: Error;
    messageSkipReason?: string;
    pushError?: Error;
    queueRefuses: Set<string>;
  } = { chatFails: false, queueRefuses: new Set() };

  const gateway = {
    deliverChannelMessage: async (input: Row) => {
      if (outside.messageError) throw outside.messageError;
      if (outside.messageSkipReason)
        return { reason: outside.messageSkipReason, status: 'skipped' };
      messages.push(input);
      return { messageId: `message-${messages.length}`, status: 'delivered' };
    },
    deliverEmail: async (input: Row) => {
      if (outside.emailError) throw outside.emailError;
      emails.push(input);
      return `email-${emails.length}`;
    },
    deliverPush: async (input: { messages: Row[] }) => {
      if (outside.pushError) throw outside.pushError;
      pushes.push(...input.messages);
      return {
        deliveredCount: input.messages.length,
        invalidTokens: [],
        isConfigured: true,
        messageIds: ['push-1'],
      };
    },
  } as unknown as NotificationsService;
  const queue = {
    enqueue: async (id: string) => {
      if (outside.queueRefuses.has(id)) throw new Error('Redis unavailable');
      queued.push(id);
    },
  } as unknown as WorkflowNotificationQueueService;
  const config = {
    apiUrl: 'https://api.example.com',
    cdnSigningPrivateKey: 'signing-key',
    get: (key: string) => (key === 'GENFEEDAI_APP_URL' ? APP_URL : undefined),
    isAuthorizedMediaDeliveryEnabled: true,
  } as unknown as ConfigService;

  const reports = new AgentReportDeliveryService(
    prisma,
    {
      decrypt: (value: string) => value.replace('sealed:', ''),
    } as unknown as CredentialCryptoService,
    { set: async () => true } as unknown as CacheService,
    new AgentReportAccessService(prisma),
    {
      post: (url: string, body: Row) => {
        if (outside.chatFails)
          return throwError(() => new Error('chat provider is down'));
        chatPosts.push({ body, url });
        return of({
          data: { id: 'chat-1', ok: true, result: { message_id: 7 } },
        });
      },
    } as unknown as HttpService,
  );
  const push = new PushDeliveryService(
    prisma,
    new PushDevicesService(prisma),
    gateway,
    {
      count: async () => ({ unreadCount: 3 }),
    } as unknown as NotificationInboxService,
  );
  const media = new EmailMediaUrlService(
    config,
    prisma,
    {} as unknown as MediaUrlService,
    logger,
    {} as unknown as FilesClientService,
  );

  const serviceWith = (
    parts: {
      agentWakes?: AgentWakeDeliveryService;
      isPushAvailable?: boolean;
    } = {},
  ) =>
    new WorkflowNotificationDeliveryService(
      prisma,
      gateway,
      queue,
      logger,
      undefined,
      config,
      reports,
      parts.isPushAvailable === false ? undefined : push,
      media,
      parts.agentWakes,
    );

  const find = (name: string, id: string): Row => {
    const row = tables.table(name).find((entry) => entry.id === id);
    if (!row) throw new Error(`No ${name} ${id}`);
    return row;
  };

  /** A due delivery with the event it reports. */
  const addDelivery = (
    delivery: Row = {},
    event: Row = {},
    id = 'delivery-1',
  ): void => {
    const eventId = `event-of-${id}`;
    tables.insert('notificationEvent', {
      eventKey: 'workflow-execution-completed',
      id: eventId,
      organizationId: ORG,
      payload: workflowPayload(),
      sourceId: 'execution-1',
      sourceType: 'workflow_execution',
      ...event,
    });
    tables.insert('notificationDelivery', {
      eventId,
      id,
      nextAttemptAt: new Date(Date.now() - 1000),
      ...delivery,
    });
  };

  return {
    addDelivery,
    chatPosts,
    delivery: (id = 'delivery-1') => find('notificationDelivery', id),
    emails,
    failingQueries,
    find,
    insert: (name: string, row: Row) => tables.insert(name, row),
    logger,
    messages,
    outside,
    pushes,
    queued,
    service: serviceWith(),
    serviceWith,
  };
}
