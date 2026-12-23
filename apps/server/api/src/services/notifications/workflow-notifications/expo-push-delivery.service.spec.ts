import { NotificationInboxService } from '@api/services/notifications/inbox/notification-inbox.service';
import { NotificationsService } from '@api/services/notifications/notifications.service';
import { PushDevicesService } from '@api/services/notifications/push-devices/push-devices.service';
import { ExpoPushDeliveryService } from '@api/services/notifications/workflow-notifications/expo-push-delivery.service';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import {
  ANALYTICS_DAILY_BRIEF_NOTIFICATION_TOPIC,
  DISCOVERY_NEWS_NOTIFICATION_TOPIC,
  type IPushDeliveryRequest,
  PUBLISHING_DRAFTS_READY_NOTIFICATION_TOPIC,
} from '@genfeedai/contracts/interfaces';
import { Test, type TestingModule } from '@nestjs/testing';

describe('ExpoPushDeliveryService', () => {
  let service: ExpoPushDeliveryService;
  let storedPreference: { isEnabled: boolean } | null;
  let activeDevices: Array<{ id: string; platform: string; token: string }>;
  let sentRequests: IPushDeliveryRequest[];
  let softDeletedTokens: string[];
  let providerResponse: {
    deliveredCount: number;
    invalidTokens: string[];
    ticketIds: string[];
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
      { id: 'dev_1', platform: 'ios', token: 'ExponentPushToken[valid-1]' },
      {
        id: 'dev_2',
        platform: 'android',
        token: 'ExponentPushToken[stale-2]',
      },
    ];
    providerResponse = {
      deliveredCount: 1,
      invalidTokens: ['ExponentPushToken[stale-2]'],
      ticketIds: ['expo-ticket-1'],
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
        ExpoPushDeliveryService,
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

    service = module.get(ExpoPushDeliveryService);
  });

  it('delivers privacy-safe payloads for drafts-ready and soft-deletes invalid Expo tokens', async () => {
    const outcome = await service.deliver(baseRecipient);

    expect(outcome).toEqual({
      providerMessageId: 'expo-ticket-1',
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
            to: 'ExponentPushToken[valid-1]',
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
            to: 'ExponentPushToken[stale-2]',
          },
        ],
      },
    ]);
    expect(softDeletedTokens).toEqual(['ExponentPushToken[stale-2]']);
  });

  it('supports discovery.news and analytics.daily_brief topics with privacy-safe copy', async () => {
    activeDevices = [
      { id: 'dev_1', platform: 'ios', token: 'ExponentPushToken[valid-1]' },
    ];
    providerResponse = {
      deliveredCount: 1,
      invalidTokens: [],
      ticketIds: ['expo-ticket-2'],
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

  it('does not blame the devices when Expo rejects the message itself', async () => {
    providerResponse = { deliveredCount: 0, invalidTokens: [], ticketIds: [] };
    await expect(service.deliver(baseRecipient)).resolves.toEqual({
      reason: 'provider_rejected',
      status: 'skipped',
    });
    expect(softDeletedTokens).toEqual([]);
  });

  it('skips delivery when all devices are rejected as invalid after soft-deleting them', async () => {
    providerResponse = {
      deliveredCount: 0,
      invalidTokens: [
        'ExponentPushToken[valid-1]',
        'ExponentPushToken[stale-2]',
      ],
      ticketIds: [],
    };

    await expect(service.deliver(baseRecipient)).resolves.toEqual({
      reason: 'all_devices_invalid',
      status: 'skipped',
    });
    expect(softDeletedTokens).toEqual([
      'ExponentPushToken[valid-1]',
      'ExponentPushToken[stale-2]',
    ]);
  });
});
