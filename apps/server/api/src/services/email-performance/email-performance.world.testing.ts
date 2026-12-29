import { createHmac } from 'node:crypto';
import { NewsletterProviderEventsService } from '@api/collections/newsletter-sends/services/newsletter-provider-events.service';
import { emailIdentityHash } from '@api/services/email-performance/email-performance.security';
import { EmailPerformanceService } from '@api/services/email-performance/email-performance.service';
import type { QueueSystemEmailInput } from '@api/services/email-performance/email-performance.types';
import { SystemEmailEligibilityService } from '@api/services/lifecycle-emails/system-email-eligibility.service';
import type { NotificationsService } from '@api/services/notifications/notifications.service';
import { NotificationPreferenceService } from '@api/services/notifications/workflow-notifications/notification-preference.service';
import type { WorkflowNotificationQueueService } from '@api/services/notifications/workflow-notifications/workflow-notification-queue.service';
import {
  createInMemoryPrisma,
  createInMemoryTables,
  type Row,
} from '@api/shared/testing/in-memory-tables';
import { asConfigService } from '@libs/config/config.mock';
import { createMockLogger } from '@libs/logger/logger.mock';
import { asPrismaService } from '@libs/prisma/prisma.mock';

export const NOW = new Date('2026-09-08T12:00:00Z');
export const later = (ms: number) => new Date(NOW.getTime() + ms);
export const EMAIL = 'creator@example.test';
const APP_URL = 'https://app.example.test';
const LINK_PATTERN = /\/click\/([\w-]{43})/;

type SentEmail = {
  html: string;
  idempotencyKey?: string;
  subject: string;
  text?: string;
  to: string;
};

const TABLES = {
  defaults: { notificationDelivery: { attemptCount: 0, status: 'pending' } },
  relations: {
    billingAccount: {
      members: {
        from: 'id',
        isMany: true,
        table: 'billingAccountMember',
        to: 'billingAccountId',
      },
    },
    emailClick: {
      message: { from: 'messageId', table: 'emailMessage', to: 'id' },
    },
    ingredient: {
      brand: { from: 'brandId', table: 'brand', to: 'id' },
      organization: { from: 'organizationId', table: 'organization', to: 'id' },
    },
    notificationDelivery: {
      emailMessage: { from: 'id', table: 'emailMessage', to: 'deliveryId' },
      event: { from: 'eventId', table: 'notificationEvent', to: 'id' },
      user: { from: 'userId', table: 'user', to: 'id' },
    },
    organization: {
      billingAccount: {
        from: 'billingAccountId',
        table: 'billingAccount',
        to: 'id',
      },
    },
  },
  unique: {
    emailConversion: ['organizationId', 'userId', 'goal', 'sourceId'],
    emailMessage: [
      { columns: ['deliveryId'] },
      { columns: ['clickTokenHash'] },
      { columns: ['providerMessageId'] },
    ],
    emailProviderEvent: ['id'],
    emailSignalCheckpoint: ['organizationId', 'stream'],
    emailSuppression: ['recipientHash'],
    notificationDelivery: ['idempotencyKey'],
    notificationEvent: ['deduplicationKey'],
  },
} as const;

/**
 * The real email service with its outbox, preferences, eligibility and
 * newsletter receipts on fake tables, a fake sender and a fake queue.
 */
export function createEmailWorld() {
  const tables = createInMemoryTables(TABLES);
  const { insert, table } = tables;
  insert('user', { email: EMAIL, id: 'user-1' });
  insert('organization', { id: 'org-1' });
  insert('member', {
    id: 'member-1',
    isActive: true,
    organizationId: 'org-1',
    userId: 'user-1',
  });
  insert('lifecycleEmailDelivery', {
    id: 'lifecycle-1',
    status: 'queued',
    userId: 'user-1',
  });

  /** What happens elsewhere just before a query, once. */
  const beforeQuery = new Map<string, () => void>();
  /** Why the next transactions cannot run. */
  const transactionErrors: Error[] = [];
  const prisma = asPrismaService(
    createInMemoryPrisma(tables, {
      methods: (client) => {
        const { $transaction: run } = client as {
          $transaction: (work: unknown) => Promise<unknown>;
        };
        return {
          $transaction: async (work: unknown) => {
            const error = transactionErrors.shift();
            if (error) throw error;
            return run(work);
          },
        };
      },
      onQuery: (statement) => {
        const happen = beforeQuery.get(statement);
        beforeQuery.delete(statement);
        happen?.();
      },
    }) as object,
  );

  const sender = {
    /** Runs on each email; throw to make the provider refuse it. */
    onSend: (): void => undefined,
    sent: [] as SentEmail[],
  };
  const queue = {
    /** Runs on each job; throw to make the queue refuse it. */
    onAdd: (): void => undefined,
    ids: [] as string[],
  };
  const settings: Record<string, string | undefined> = {
    GENFEEDAI_APP_URL: APP_URL,
    RESEND_WEBHOOK_SECRET: `whsec_${Buffer.from('test-secret').toString('base64')}`,
  };
  const config = {
    apiUrl: 'https://api.example.test',
    get: (key: string) => settings[key],
  };
  const logger = createMockLogger();
  const service = new EmailPerformanceService(
    prisma,
    {
      deliverEmail: async (email: SentEmail) => {
        sender.onSend();
        sender.sent.push(email);
        return `provider-${sender.sent.length}`;
      },
    } as unknown as NotificationsService,
    {
      enqueue: async (id: string) => {
        queue.onAdd();
        queue.ids.push(id);
      },
    } as unknown as WorkflowNotificationQueueService,
    new NotificationPreferenceService(prisma),
    new SystemEmailEligibilityService(prisma),
    asConfigService(config),
    logger,
    new NewsletterProviderEventsService(prisma),
  );

  const delivery = () => table('notificationDelivery')[0];
  const message = () => table('emailMessage')[0];
  /** Queues a setup reminder, which goes out until the setup is complete. */
  const queueEmail = (change: Partial<QueueSystemEmailInput> = {}) =>
    service.queueEmail({
      destinationUrl: '/assets',
      goal: 'publish_content',
      html: '<a href="{{emailActionUrl}}">Continue</a>',
      idempotencyKey: 'setup-1',
      lifecycleDeliveryId: 'lifecycle-1',
      organizationId: 'org-1',
      subject: 'Finish setup',
      templateKey: 'setup-reminder',
      topic: 'lifecycle.onboarding',
      userId: 'user-1',
      ...change,
    });
  /** Delivers the email as the worker does: it claims it first. */
  const deliver = (attemptCount = 1) => {
    Object.assign(delivery(), {
      attemptCount,
      lockedAt: NOW,
      status: 'processing',
    });
    return service.deliverClaimed(String(delivery().id));
  };

  return {
    addClick: (row: Row = {}) =>
      insert('emailClick', {
        messageId: 'message-1',
        occurredAt: NOW,
        organizationId: 'org-1',
        userId: 'user-1',
        ...row,
      }),
    /** Adds an email the provider has accepted as `provider-1`. */
    addMessage: (row: Row = {}) =>
      insert('emailMessage', {
        acceptedAt: NOW,
        clickTokenHash: emailIdentityHash('a'.repeat(43)),
        deliveryId: 'delivery-1',
        destinationUrl: `${APP_URL}/assets`,
        goal: 'publish_content',
        id: 'message-1',
        organizationId: 'org-1',
        providerMessageId: 'provider-1',
        recipientHash: emailIdentityHash(EMAIL),
        userId: 'user-1',
        ...row,
      }),
    beforeQuery,
    config,
    deliver,
    delivery,
    lifecycle: () => table('lifecycleEmailDelivery')[0],
    logger,
    message,
    prisma,
    queue,
    queueEmail,
    /** Posts a provider receipt as the signed webhook does. */
    receive: (body: unknown, id = 'receipt-1') => {
      const raw = Buffer.from(
        typeof body === 'string' ? body : JSON.stringify(body),
      );
      const timestamp = String(Math.floor(Date.now() / 1000));
      const signature = createHmac('sha256', Buffer.from('test-secret'))
        .update(`${id}.${timestamp}.`)
        .update(raw)
        .digest('base64');
      return service.receiveWebhook(raw, {
        id,
        signature: `v1,${signature}`,
        timestamp,
      });
    },
    sender,
    service,
    settings,
    tables,
    /** The secret part of the link in the stored email. */
    token: (): string => {
      const { payload } = table('notificationEvent')[0];
      return LINK_PATTERN.exec(String((payload as Row).html))?.[1] ?? '';
    },
    transactionErrors,
  };
}
