import { NotificationsService } from '@api/services/notifications/notifications.service';
import { PushDevicesService } from '@api/services/notifications/push-devices/push-devices.service';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import {
  ANALYTICS_DAILY_BRIEF_NOTIFICATION_TOPIC,
  DISCOVERY_NEWS_NOTIFICATION_TOPIC,
  defaultPushNotificationPreference,
  PUBLISHING_DRAFTS_READY_NOTIFICATION_TOPIC,
} from '@genfeedai/contracts/interfaces';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

interface PushRecipientDelivery {
  idempotencyKey: string;
  organizationId: string;
  topic: string;
  userId: string;
  user: { isDeleted: boolean };
  event: {
    eventKey: string;
    sourceId: string;
    sourceType: string;
  };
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
  'publishing.status': {
    body: 'A scheduled post needs your attention.',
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
 * Delivers mobile push notifications through Expo Push (#6313).
 * Payloads intentionally carry only a static title/body, topic and opaque
 * source id — never private content or secrets.
 */
@Traced()
@Injectable()
export class ExpoPushDeliveryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly pushDevicesService: PushDevicesService,
    private readonly notificationsService: NotificationsService,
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
    const data: Record<string, string> = {
      id: recipient.event.sourceId,
      topic: recipient.topic,
      type: recipient.topic,
    };

    const result = await this.notificationsService.deliverPush({
      idempotencyKey: recipient.idempotencyKey,
      messages: devices.map((device) => ({
        body: copy.body,
        data,
        sound: 'default',
        title: copy.title,
        to: device.token,
      })),
    });

    if (result.invalidTokens.length > 0) {
      await this.pushDevicesService.softDeleteTokens(
        recipient.organizationId,
        recipient.userId,
        result.invalidTokens,
      );
    }

    if (result.deliveredCount === 0) {
      return { reason: 'all_devices_invalid', status: 'skipped' };
    }

    return {
      providerMessageId: result.ticketIds[0] ?? 'expo-delivered',
      status: 'delivered',
    };
  }
}
