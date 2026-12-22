import { isYoutubeHiddenFrom } from '@api/action-origin/youtube-app-only.policy';
import { Prisma } from '@genfeedai/prisma';

/** A reply bot keeps its platform in the `config` JSON column. */
const CONFIG_PLATFORM_PATH = ['platform'];

/** Matches reply bots that answer on YouTube. */
export function replyBotConfigOnYoutubeWhere(): Prisma.ReplyBotConfigWhereInput {
  return { config: { equals: 'youtube', path: CONFIG_PLATFORM_PATH } };
}

/**
 * Leaves YouTube reply bots out of a list for a caller outside the Genfeed
 * app (`{}` otherwise). A bot with no stored platform stays in: a bare
 * `NOT (platform = 'youtube')` would drop it, because the comparison is NULL.
 */
export function replyBotConfigNotOnYoutubeWhere(): Prisma.ReplyBotConfigWhereInput {
  if (!isYoutubeHiddenFrom()) return {};
  return {
    OR: [
      { NOT: replyBotConfigOnYoutubeWhere() },
      {
        NOT: {
          config: { not: Prisma.DbNull, path: CONFIG_PLATFORM_PATH },
        },
      },
    ],
  };
}

/**
 * Leaves the activity of YouTube reply bots out of a list for a caller outside
 * the Genfeed app. An activity carries no platform of its own; it takes the
 * platform of the reply bot that produced it, and one with no reply bot stays.
 */
export function botActivityNotOnYoutubeWhere(): Prisma.BotActivityWhereInput {
  if (!isYoutubeHiddenFrom()) return {};
  return {
    OR: [
      { replyBotConfigId: null },
      { replyBotConfig: { is: replyBotConfigNotOnYoutubeWhere() } },
    ],
  };
}
