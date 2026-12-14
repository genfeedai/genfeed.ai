import {
  EMAIL_NOTIFICATION_CHANNEL,
  WORKFLOW_STATUS_NOTIFICATION_TOPIC,
} from '@api/services/notifications/workflow-notifications/workflow-notification.constants';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import {
  defaultNotificationChannelPreference,
  GROWTH_DESK_NOTIFICATION_TOPICS,
  type INotificationPreference,
  type NotificationChannel,
  type NotificationTopic,
  USER_NOTIFICATION_CHANNELS,
} from '@genfeedai/contracts/interfaces';
import type { NotificationPreference } from '@genfeedai/prisma';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

function toNotificationPreference(
  preference: NotificationPreference,
): INotificationPreference {
  return {
    channel: preference.channel as NotificationChannel,
    createdAt: preference.createdAt.toISOString(),
    id: preference.id,
    isDeleted: preference.isDeleted,
    isEnabled: preference.isEnabled,
    topic: preference.topic as NotificationTopic,
    updatedAt: preference.updatedAt.toISOString(),
    userId: preference.userId,
  };
}

@Traced()
@Injectable()
export class NotificationPreferenceService {
  constructor(private readonly prisma: PrismaService) {}

  async findForUser(
    userId: string,
    topic: NotificationTopic = WORKFLOW_STATUS_NOTIFICATION_TOPIC,
    channel: NotificationChannel = EMAIL_NOTIFICATION_CHANNEL,
  ): Promise<INotificationPreference> {
    const preference = await this.prisma.notificationPreference.findFirst({
      where: { channel, isDeleted: false, topic, userId },
    });

    const marketingPreference =
      channel === EMAIL_NOTIFICATION_CHANNEL && topic === 'lifecycle.onboarding'
        ? await this.prisma.lifecycleEmailPreference.findUnique({
            where: { userId },
            select: { marketingUnsubscribedAt: true },
          })
        : null;
    const unsubscribed = Boolean(marketingPreference?.marketingUnsubscribedAt);
    if (preference) {
      return {
        ...toNotificationPreference(preference),
        isEnabled: preference.isEnabled && !unsubscribed,
      };
    }
    const legacy =
      channel === EMAIL_NOTIFICATION_CHANNEL && topic === 'generation.status'
        ? await this.prisma.setting.findFirst({
            where: { userId, isDeleted: false },
            select: { isVideoNotificationsEmail: true },
          })
        : null;

    const now = new Date().toISOString();
    return {
      channel,
      createdAt: now,
      id: `default-${userId}-${topic}-${channel}`,
      isDeleted: false,
      isEnabled:
        !unsubscribed &&
        (legacy?.isVideoNotificationsEmail ??
          defaultNotificationChannelPreference(topic, channel)),
      topic,
      updatedAt: now,
      userId,
    };
  }

  async findTopicChannelMatrixForUser(
    userId: string,
  ): Promise<INotificationPreference[]> {
    // sql-risk-audit: ignore unbounded-read -- One user's rows, unique on (userId, topic, channel) and filtered to the fixed topic and channel lists, so at most topics x channels rows.
    const stored = await this.prisma.notificationPreference.findMany({
      where: {
        channel: { in: [...USER_NOTIFICATION_CHANNELS] },
        isDeleted: false,
        topic: { in: [...GROWTH_DESK_NOTIFICATION_TOPICS] },
        userId,
      },
    });
    const byKey = new Map<string, NotificationPreference>();
    for (const row of stored) {
      byKey.set(`${row.topic}:${row.channel}`, row);
    }
    const now = new Date().toISOString();
    const rows: INotificationPreference[] = [];
    for (const topic of GROWTH_DESK_NOTIFICATION_TOPICS) {
      for (const channel of USER_NOTIFICATION_CHANNELS) {
        const existing = byKey.get(`${topic}:${channel}`);
        rows.push(
          existing
            ? toNotificationPreference(existing)
            : {
                channel,
                createdAt: now,
                id: `default-${userId}-${topic}-${channel}`,
                isDeleted: false,
                isEnabled: defaultNotificationChannelPreference(topic, channel),
                topic,
                updatedAt: now,
                userId,
              },
        );
      }
    }
    return rows;
  }

  async setForUser(
    userId: string,
    isEnabled: boolean,
    topic: NotificationTopic = WORKFLOW_STATUS_NOTIFICATION_TOPIC,
    channel: NotificationChannel = EMAIL_NOTIFICATION_CHANNEL,
  ): Promise<INotificationPreference> {
    if (topic === 'lifecycle.onboarding' && isEnabled) {
      // sql-risk-audit: ignore bulk-write-tenant-review -- LifecycleEmailPreference.userId is unique and this model has no organization column, so this clears the marketing unsubscribe on exactly one row for that user.
      await this.prisma.lifecycleEmailPreference.updateMany({
        where: { userId },
        data: { marketingUnsubscribedAt: null },
      });
    }
    const preference = await this.prisma.notificationPreference.upsert({
      create: { channel, isEnabled, topic, userId },
      update: { isDeleted: false, isEnabled },
      where: { userId_topic_channel: { channel, topic, userId } },
    });

    return toNotificationPreference(preference);
  }
}
