import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { traced } from '@libs/tracing/traced';

type OrganizationChannels = { email: boolean; telegram: boolean };

/** What the organization's owners and admins allow its notifications to use. */
export const readOrganizationChannels = traced(
  'readOrganizationChannels',
  async (
    prisma: PrismaService,
    organizationId: string,
  ): Promise<OrganizationChannels> => {
    const settings = await prisma.organizationSetting.findUnique({
      select: {
        isNotificationsEmailEnabled: true,
        isNotificationsTelegramEnabled: true,
      },
      where: { organizationId },
    });
    return {
      email: settings?.isNotificationsEmailEnabled ?? true,
      telegram: settings?.isNotificationsTelegramEnabled ?? true,
    };
  },
);

/**
 * Why the organization's switches hold back a delivery, or `null` when it goes
 * out. Only notifications to its members answer to them. Billing mail always
 * arrives, and so does a ready-made message: an invitation (which shares its
 * topic with the getting-started emails), or a step a customer put in a
 * workflow. The trend summary is the one ready-made message that is a
 * notification.
 */
export const readOrganizationChannelRefusal = traced(
  'readOrganizationChannelRefusal',
  async (
    prisma: PrismaService,
    delivery: {
      channel: string;
      event: { sourceType: string };
      message: unknown;
      organizationId: string | null;
      topic: string;
    },
  ): Promise<string | null> => {
    const { channel, organizationId } = delivery;
    if (!organizationId || (channel !== 'email' && channel !== 'telegram'))
      return null;
    if (delivery.topic.startsWith('billing.')) return null;
    if (delivery.message && delivery.event.sourceType !== 'trend_summary')
      return null;
    const channels = await readOrganizationChannels(prisma, organizationId);
    return channels[channel] ? null : `organization_${channel}_disabled`;
  },
);
