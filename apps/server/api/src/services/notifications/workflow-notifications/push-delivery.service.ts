import { NotificationInboxService } from '@api/services/notifications/inbox/notification-inbox.service';
import { NotificationsService } from '@api/services/notifications/notifications.service';
import { PushDevicesService } from '@api/services/notifications/push-devices/push-devices.service';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { scopedWhere } from '@api/tenancy/scoped-where';
import {
  ANALYTICS_DAILY_BRIEF_NOTIFICATION_TOPIC,
  DISCOVERY_NEWS_NOTIFICATION_TOPIC,
  defaultPushNotificationPreference,
  PUBLISHING_DRAFTS_READY_NOTIFICATION_TOPIC,
  PUBLISHING_PUBLISHED_NOTIFICATION_TOPIC,
} from '@genfeedai/contracts/interfaces';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

/** Bundled by `expo-notifications` in `apps/mobile/app.config.js`. */
const PUSH_SOUND = 'notification.wav';

interface PushRecipientDelivery {
  eventId: string;
  idempotencyKey: string;
  organizationId: string;
  topic: string;
  userId: string;
  user: { isDeleted: boolean };
  event: { sourceId: string };
}

type PushDeliveryOutcome =
  | { status: 'delivered'; providerMessageId: string }
  | { status: 'skipped'; reason: string };

const TOPIC_COPY: Readonly<Record<string, { title: string; body: string }>> = {
  [PUBLISHING_DRAFTS_READY_NOTIFICATION_TOPIC]: {
    body: 'New drafts are waiting in Approvals.',
    title: 'Drafts ready for review',
  },
  [DISCOVERY_NEWS_NOTIFICATION_TOPIC]: {
    body: 'New industry news is ready for your brand.',
    title: 'Discovery update',
  },
  [ANALYTICS_DAILY_BRIEF_NOTIFICATION_TOPIC]: {
    body: 'Your daily performance brief is ready.',
    title: 'Daily analytics brief',
  },
  [PUBLISHING_PUBLISHED_NOTIFICATION_TOPIC]: {
    body: 'Your post is live.',
    title: 'Post published',
  },
  'publishing.status': {
    body: 'A post needs your attention.',
    title: 'Publishing update',
  },
  'trends.summary': {
    body: 'A trend summary is ready to review.',
    title: 'Trend update',
  },
};

function buildPrivacySafeCopy(topic: string): { title: string; body: string } {
  return (
    TOPIC_COPY[topic] ?? {
      body: 'Open Genfeed to view the update.',
      title: 'New Genfeed update',
    }
  );
}

/**
 * Delivers mobile push notifications to a member's phones (#6313).
 * Payloads intentionally carry only a static title/body, topic and opaque
 * source id — never private content or secrets.
 */
@Traced()
@Injectable()
export class PushDeliveryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly pushDevicesService: PushDevicesService,
    private readonly notificationsService: NotificationsService,
    private readonly inbox: NotificationInboxService,
  ) {}

  async deliver(
    recipient: PushRecipientDelivery,
  ): Promise<PushDeliveryOutcome> {
    if (recipient.user.isDeleted) {
      return { reason: 'recipient_disabled_or_unavailable', status: 'skipped' };
    }

    // tenant-scope-ignore: preferences are globally user-owned; recipient.userId comes from the organization-scoped claimed delivery
    const preference = await this.prisma.notificationPreference.findFirst({
      select: { isEnabled: true },
      where: {
        channel: 'push',
        isDeleted: false,
        topic: recipient.topic,
        userId: recipient.userId,
      },
    });
    const isEnabled =
      preference?.isEnabled ??
      defaultPushNotificationPreference(recipient.topic);
    if (!isEnabled) {
      return { reason: 'recipient_disabled_or_unavailable', status: 'skipped' };
    }

    const member = await this.prisma.member.findFirst({
      select: { id: true },
      where: {
        isActive: true,
        isDeleted: false,
        organization: { is: { isDeleted: false } },
        organizationId: recipient.organizationId,
        user: { is: { isDeleted: false } },
        userId: recipient.userId,
      },
    });
    if (!member) {
      return { reason: 'recipient_membership_revoked', status: 'skipped' };
    }

    const devices = await this.pushDevicesService.listActiveForUser(
      recipient.organizationId,
      recipient.userId,
    );
    if (devices.length === 0) {
      return { reason: 'no_registered_devices', status: 'skipped' };
    }

    const copy = buildPrivacySafeCopy(recipient.topic);
    const [inboxItem, { unreadCount }] = await Promise.all([
      this.prisma.notificationInboxItem.findFirst({
        select: { id: true },
        where: scopedWhere(recipient.organizationId, {
          eventId: recipient.eventId,
          userId: recipient.userId,
        }),
      }),
      this.inbox.count(recipient.organizationId, recipient.userId),
    ]);
    const data: Record<string, string> = {
      id: recipient.event.sourceId,
      topic: recipient.topic,
      ...(inboxItem ? { notificationId: inboxItem.id } : {}),
    };

    const result = await this.notificationsService.deliverPush({
      idempotencyKey: recipient.idempotencyKey,
      messages: devices.map((device) => ({
        badge: unreadCount,
        body: copy.body,
        data,
        sound: PUSH_SOUND,
        title: copy.title,
        to: device.token,
      })),
    });

    if (!result.isConfigured) {
      return { reason: 'push_not_configured', status: 'skipped' };
    }

    if (result.invalidTokens.length > 0) {
      await this.pushDevicesService.softDeleteTokens(
        recipient.organizationId,
        recipient.userId,
        result.invalidTokens,
      );
    }

    if (result.deliveredCount === 0) {
      return {
        reason:
          result.invalidTokens.length === devices.length
            ? 'all_devices_invalid'
            : 'provider_rejected',
        status: 'skipped',
      };
    }

    return {
      providerMessageId: result.messageIds[0] ?? 'apns-delivered',
      status: 'delivered',
    };
  }
}
