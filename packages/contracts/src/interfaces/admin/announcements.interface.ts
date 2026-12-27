export type AnnouncementChannel = 'discord' | 'twitter';

/** `unknown`: nobody can tell whether the channel got the announcement. */
export type AnnouncementDeliveryStatus = 'delivered' | 'failed' | 'unknown';

export interface IAnnouncementBroadcastRequest {
  body: string;
  tweetText?: string;
  channels: AnnouncementChannel[];
  discordChannelId?: string;
}

export interface IAnnouncement {
  id: string;
  body: string;
  tweetText?: string;
  channels: AnnouncementChannel[];
  discordChannelId?: string;
  discordMessageUrl?: string;
  discordStatus?: AnnouncementDeliveryStatus;
  tweetUrl?: string;
  createdAt: string;
  publishedAt?: string;
}
