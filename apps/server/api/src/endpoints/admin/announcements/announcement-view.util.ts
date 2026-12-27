import type { AnnouncementDocument } from '@api/collections/announcements/schemas/announcement.schema';
import type {
  AnnouncementDeliveryStatus,
  IAnnouncement,
} from '@genfeedai/contracts/interfaces';

type AnnouncementConfig = Partial<
  Omit<IAnnouncement, 'body' | 'createdAt' | 'id'>
> & {
  /** Written before statuses existed. True only meant "handed to Redis". */
  discordDelivered?: boolean;
};

export type AnnouncementView = Omit<IAnnouncement, 'createdAt'> & {
  createdAt: Date;
};

function readDiscordStatus(
  config: AnnouncementConfig,
): AnnouncementDeliveryStatus | undefined {
  if (config.discordStatus || !config.channels?.includes('discord')) {
    return config.discordStatus;
  }
  return config.discordDelivered === false ? 'failed' : 'unknown';
}

/** The announcement as the admin page reads it. */
export function toAnnouncementView(
  announcement: AnnouncementDocument,
): AnnouncementView {
  const { discordDelivered: _, ...config } = (announcement.config ??
    {}) as AnnouncementConfig;
  return {
    ...config,
    body: announcement.content ?? '',
    channels: config.channels ?? [],
    createdAt: announcement.createdAt,
    discordStatus: readDiscordStatus(announcement.config as AnnouncementConfig),
    id: announcement.id,
  };
}
