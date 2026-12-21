import { getActionOriginContext } from '@api/action-origin/action-origin.context';
import {
  ActionOrigin,
  YOUTUBE_APP_ONLY_ERROR_CODE,
  YOUTUBE_APP_ONLY_MESSAGE,
} from '@genfeedai/contracts';
import {
  type GenerationEntry,
  GenerationEntryAttribution,
  GenerationEntryChannel,
  parseGenerationEntry,
} from '@genfeedai/contracts/interfaces/content/generation-entry.interface';
import { Prisma } from '@genfeedai/prisma';
import { ForbiddenException } from '@nestjs/common';

/**
 * YouTube stays inside the Genfeed app: web, desktop, mobile and the in-app
 * agent. An MCP client, an API key or a linked chat app neither reads YouTube
 * data nor starts a YouTube action. Every check below asks this one rule.
 *
 * To open YouTube to outside callers again, set this to false. The member
 * approval rule (`assertYoutubeMemberApproval`) still applies after it.
 */
const IS_YOUTUBE_APP_ONLY = true;

const OUTSIDE_ORIGINS: ReadonlySet<ActionOrigin> = new Set([
  ActionOrigin.API,
  ActionOrigin.CLI,
  ActionOrigin.MCP,
]);

/**
 * Where an agent turn or a card press entered. The in-app agent runs as AGENT
 * for every surface, so its entry channel tells an MCP-, API- or chat-app-started
 * turn from one a member started in the app.
 */
const OUTSIDE_ENTRY_CHANNELS: ReadonlySet<GenerationEntryChannel> = new Set([
  GenerationEntryChannel.API,
  GenerationEntryChannel.CHAT_APP,
  GenerationEntryChannel.MCP,
]);

/** Where a call started: the live request, or what a stored approval recorded. */
export interface YoutubeAccessSource {
  origin: ActionOrigin;
  generationEntry?: GenerationEntry | undefined;
}

/** Raised for a YouTube read or action that came from outside the Genfeed app. */
export class YoutubeAppOnlyException extends ForbiddenException {
  constructor() {
    super({
      code: YOUTUBE_APP_ONLY_ERROR_CODE,
      detail: YOUTUBE_APP_ONLY_MESSAGE,
      message: YOUTUBE_APP_ONLY_MESSAGE,
      title: 'YouTube is available only in the Genfeed app',
    });
  }
}

/** True when this caller may not see or act on YouTube. */
export function isYoutubeHiddenFrom(
  source: YoutubeAccessSource = getActionOriginContext(),
): boolean {
  if (!IS_YOUTUBE_APP_ONLY) return false;
  if (OUTSIDE_ORIGINS.has(source.origin)) return true;
  const channel = parseGenerationEntry(source.generationEntry)?.channel;
  return channel !== undefined && OUTSIDE_ENTRY_CHANNELS.has(channel);
}

/**
 * An organization's outbound webhook delivers to a server outside the Genfeed
 * app, like an API client, so it carries no YouTube data under this rule.
 */
export function isYoutubeHiddenFromWebhooks(): boolean {
  return isYoutubeHiddenFrom({ origin: ActionOrigin.API });
}

/**
 * A report posted to a linked chat channel, and the buttons under it, reach the
 * member outside the Genfeed app without an agent turn to carry the channel.
 */
const CHAT_APP_SOURCE: YoutubeAccessSource = {
  generationEntry: {
    attribution: GenerationEntryAttribution.SERVER_VERIFIED,
    channel: GenerationEntryChannel.CHAT_APP,
  },
  origin: ActionOrigin.AGENT,
};

export function isYoutubeHiddenFromChatApps(): boolean {
  return isYoutubeHiddenFrom(CHAT_APP_SOURCE);
}

export function isYoutubePlatform(platform: unknown): boolean {
  return typeof platform === 'string' && platform.toLowerCase() === 'youtube';
}

/** Refuses an outside caller any YouTube call, whatever the platform names. */
export function assertYoutubeAvailable(
  source: YoutubeAccessSource = getActionOriginContext(),
): void {
  if (isYoutubeHiddenFrom(source)) throw new YoutubeAppOnlyException();
}

/** Refuses an outside caller a record, target or action on YouTube. */
export function assertPlatformAvailable(
  platform: unknown,
  source: YoutubeAccessSource = getActionOriginContext(),
): void {
  if (isYoutubePlatform(platform)) assertYoutubeAvailable(source);
}

/** Drops YouTube items from a mixed list for an outside caller. */
export function withoutHiddenYoutube<T>(
  items: readonly T[],
  platformOf: (item: T) => unknown,
): T[] {
  if (!isYoutubeHiddenFrom()) return [...items];
  return items.filter((item) => !isYoutubePlatform(platformOf(item)));
}

/**
 * A Prisma `where` fragment that leaves YouTube rows out for an outside caller
 * (`{}` otherwise). `youtube` is the stored value: `'youtube'` for text
 * columns, `'YOUTUBE'` for the credential platform enum.
 */
export function hiddenYoutubeWhere<V extends string>(
  youtube: V,
): { platform?: { not: V } } {
  return isYoutubeHiddenFrom() ? { platform: { not: youtube } } : {};
}

/**
 * `hiddenYoutubeWhere` for a nullable platform column: SQL leaves a null
 * platform out of `platform <> 'youtube'`, so rows without one are kept here.
 * Spread it where the query has no other `OR`.
 */
export function hiddenYoutubeNullableWhere<V extends string>(
  youtube: V,
): { OR?: [{ platform: null }, { platform: { not: V } }] } {
  return isYoutubeHiddenFrom()
    ? { OR: [{ platform: null }, { platform: { not: youtube } }] }
    : {};
}

/**
 * The SQL twin of `hiddenYoutubeWhere` for raw queries: `AND <column> is not
 * YouTube` for an outside caller, nothing otherwise. Works on text and enum
 * columns alike; a null platform stays in.
 */
export function hiddenYoutubeSql(column: string): Prisma.Sql {
  return isYoutubeHiddenFrom()
    ? Prisma.sql`AND lower(COALESCE(${Prisma.raw(column)}::text, '')) <> 'youtube'`
    : Prisma.empty;
}
