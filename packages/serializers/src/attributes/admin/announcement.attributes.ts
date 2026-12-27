import { createEntityAttributes } from '@genfeedai/helpers';

export const announcementAttributes = createEntityAttributes([
  'authorId',
  'body',
  'channels',
  'discordChannelId',
  'discordMessageUrl',
  'discordStatus',
  'isDeleted',
  'publishedAt',
  'tweetId',
  'tweetText',
  'tweetUrl',
]);
