import { NotificationInboxService } from '@api/services/notifications/inbox/notification-inbox.service';
import { NotificationsService } from '@api/services/notifications/notifications.service';
import { PushDevicesService } from '@api/services/notifications/push-devices/push-devices.service';
import { PushDeliveryService } from '@api/services/notifications/workflow-notifications/push-delivery.service';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import {
  ANALYTICS_DAILY_BRIEF_NOTIFICATION_TOPIC,
  DISCOVERY_NEWS_NOTIFICATION_TOPIC,
  type IPushDeliveryRequest,
  PUBLISHING_DRAFTS_READY_NOTIFICATION_TOPIC,
} from '@genfeedai/contracts/interfaces';
import { Test, type TestingModule } from '@nestjs/testing';

describe('PushDeliveryService', () => {
  let service: PushDeliveryService;
  let storedPreference: { isEnabled: boolean } | null;
  let activeDevices: Array<{ id: string; platform: string; token: string }>;
  let sentRequests: IPushDeliveryRequest[];
  let softDeletedTokens: string[];
  let providerResponse: {
    deliveredCount: number;
    invalidTokens: string[];
    isConfigured: boolean;
    messageIds: string[];
  };

  const baseRecipient = {
    event: { sourceId: 'run_42' },
    eventId: 'event_1',
    idempotencyKey: 'drafts-ready/org_1/brand_1/123/user_1/push',
    organizationId: 'org_1',
    topic: PUBLISHING_DRAFTS_READY_NOTIFICATION_TOPIC,
    user: { isDeleted: false },
    userId: 'user_1',
  };

  beforeEach(async () => {
    storedPreference = null;
    sentRequests = [];
    softDeletedTokens = [];
    activeDevices = [
      { id: 'dev_1', platform: 'ios', token: 'aa01' },
      {
        id: 'dev_2',
        platform: 'ios',
        token: 'aa02',
      },
    ];
    providerResponse = {
      deliveredCount: 1,
      invalidTokens: ['aa02'],
      isConfigured: true,
      messageIds: ['apns-message-1'],
    };

    const prisma = {
      member: { findFirst: async () => ({ id: 'mem_1' }) },
      notificationInboxItem: {
        findFirst: async ({
          where,
        }: {
          where: { eventId: string; organizationId: string; userId: string };
        }) =>
          where.eventId === 'event_1' &&
          where.organizationId === 'org_1' &&
          where.userId === 'user_1'
            ? { id: 'inbox_1' }
            : null,
      },
      notificationPreference: { findFirst: async () => storedPreference },
    };
    const pushDevicesService = {
      listActiveForUser: async () => activeDevices,
      softDeleteTokens: async (
        _orgId: string,
        _userId: string,
        tokens: readonly string[],
      ) => {
        softDeletedTokens.push(...tokens);
        return tokens.length;
      },
    };
    const notificationsService = {
      deliverPush: async (request: IPushDeliveryRequest) => {
        sentRequests.push(request);
        return providerResponse;
      },
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        PushDeliveryService,
        { provide: PrismaService, useValue: prisma },
        { provide: PushDevicesService, useValue: pushDevicesService },
        { provide: NotificationsService, useValue: notificationsService },
        {
          provide: NotificationInboxService,
          useValue: {
            count: async (organizationId: string, userId: string) => ({
              id: organizationId,
              unreadCount:
                organizationId === 'org_1' && userId === 'user_1' ? 7 : 0,
            }),
          },
        },
      ],
    }).compile();

    service = module.get(PushDeliveryService);
  });

  it('delivers privacy-safe payloads for drafts-ready and soft-deletes invalid tokens', async () => {
    const outcome = await service.deliver(baseRecipient);

    expect(outcome).toEqual({
      providerMessageId: 'apns-message-1',
      status: 'delivered',
    });
    expect(sentRequests).toEqual([
      {
        idempotencyKey: baseRecipient.idempotencyKey,
        messages: [
          {
            badge: 7,
            body: 'New drafts are waiting in Approvals.',
            data: {
              id: 'run_42',
              notificationId: 'inbox_1',
              topic: PUBLISHING_DRAFTS_READY_NOTIFICATION_TOPIC,
            },
            sound: 'notification.wav',
            title: 'Drafts ready for review',
            to: 'aa01',
          },
          {
            badge: 7,
            body: 'New drafts are waiting in Approvals.',
            data: {
              id: 'run_42',
              notificationId: 'inbox_1',
              topic: PUBLISHING_DRAFTS_READY_NOTIFICATION_TOPIC,
            },
            sound: 'notification.wav',
            title: 'Drafts ready for review',
            to: 'aa02',
          },
        ],
      },
    ]);
    expect(softDeletedTokens).toEqual(['aa02']);
  });

  it('supports discovery.news and analytics.daily_brief topics with privacy-safe copy', async () => {
    activeDevices = [{ id: 'dev_1', platform: 'ios', token: 'aa01' }];
    providerResponse = {
      deliveredCount: 1,
      invalidTokens: [],
      isConfigured: true,
      messageIds: ['apns-message-2'],
    };

    await service.deliver({
      ...baseRecipient,
      topic: DISCOVERY_NEWS_NOTIFICATION_TOPIC,
    });
    await service.deliver({
      ...baseRecipient,
      topic: ANALYTICS_DAILY_BRIEF_NOTIFICATION_TOPIC,
    });

    expect(sentRequests.map((req) => req.messages[0]?.title)).toEqual([
      'Discovery update',
      'Daily analytics brief',
    ]);
    expect(sentRequests.map((req) => req.messages[0]?.data?.topic)).toEqual([
      DISCOVERY_NEWS_NOTIFICATION_TOPIC,
      ANALYTICS_DAILY_BRIEF_NOTIFICATION_TOPIC,
    ]);
  });

  it('skips delivery when the user disabled push notifications for the topic', async () => {
    storedPreference = { isEnabled: false };

    await expect(service.deliver(baseRecipient)).resolves.toEqual({
      reason: 'recipient_disabled_or_unavailable',
      status: 'skipped',
    });
    expect(sentRequests).toEqual([]);
  });

  it('skips delivery when the user has no active registered devices', async () => {
    activeDevices = [];

    await expect(service.deliver(baseRecipient)).resolves.toEqual({
      reason: 'no_registered_devices',
      status: 'skipped',
    });
    expect(sentRequests).toEqual([]);
  });

  it('sends a trend push only to a user who turned trends on', async () => {
    const trend = { ...baseRecipient, topic: 'trends.summary' };
    await expect(service.deliver(trend)).resolves.toMatchObject({
      status: 'skipped',
    });
    expect(sentRequests).toEqual([]);

    storedPreference = { isEnabled: true };
    await expect(service.deliver(trend)).resolves.toMatchObject({
      status: 'delivered',
    });
  });

  it('does not blame the devices when Apple rejects the message itself', async () => {
    providerResponse = {
      deliveredCount: 0,
      invalidTokens: [],
      isConfigured: true,
      messageIds: [],
    };
    await expect(service.deliver(baseRecipient)).resolves.toEqual({
      reason: 'provider_rejected',
      status: 'skipped',
    });
    expect(softDeletedTokens).toEqual([]);
  });

  it('skips push without blaming the phone when the server has no Apple key', async () => {
    providerResponse = {
      deliveredCount: 0,
      invalidTokens: [],
      isConfigured: false,
      messageIds: [],
    };
    await expect(service.deliver(baseRecipient)).resolves.toEqual({
      reason: 'push_not_configured',
      status: 'skipped',
    });
    expect(softDeletedTokens).toEqual([]);
  });

  it('skips delivery when all devices are rejected as invalid after soft-deleting them', async () => {
    providerResponse = {
      deliveredCount: 0,
      invalidTokens: ['aa01', 'aa02'],
      isConfigured: true,
      messageIds: [],
    };

    await expect(service.deliver(baseRecipient)).resolves.toEqual({
      reason: 'all_devices_invalid',
      status: 'skipped',
    });
    expect(softDeletedTokens).toEqual(['aa01', 'aa02']);
  });
});
