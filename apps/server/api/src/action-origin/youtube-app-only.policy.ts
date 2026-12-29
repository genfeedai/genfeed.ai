import {
  getActionOriginContext,
  runWithActionOrigin,
} from '@api/action-origin/action-origin.context';
import {
  ActionOrigin,
  IS_YOUTUBE_APP_ONLY,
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
 * An MCP client, an API key or a linked chat app neither reads YouTube data nor
 * starts a YouTube action. Every check below asks the one rule,
 * `IS_YOUTUBE_APP_ONLY` in `@genfeedai/contracts`. The member approval rule
 * (`assertYoutubeMemberApproval`) still applies after it is lifted.
 */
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

/**
 * A background job runs without its caller's origin, so a job an outside caller
 * starts carries this flag in its input and leaves YouTube out. Nothing is added
 * for the app.
 */
export function youtubeExclusionInput(): { isYoutubeExcluded?: true } {
  return isYoutubeHiddenFrom() ? { isYoutubeExcluded: true } : {};
}

/**
 * Runs a background job's reads the way its outside caller would see them, so
 * the filters below apply to a job flagged by `youtubeExclusionInput`.
 */
export function runWithYoutubeExclusion<T>(
  isYoutubeExcluded: boolean,
  callback: () => T,
): T {
  return isYoutubeExcluded
    ? runWithActionOrigin(
        { ...getActionOriginContext(), origin: ActionOrigin.API },
        callback,
      )
    : callback();
}

/**
 * Keeps the job id or rate-limit key of a run without YouTube apart from the
 * full one, so an outside caller's run never stands in for the app's.
 */
export function youtubeExclusionKeySuffix(): '' | '-no-youtube' {
  return isYoutubeHiddenFrom() ? '-no-youtube' : '';
}

const YOUTUBE_NAME = /you\s?tube/i;

/** For stored text and JSON that has no platform column of its own. */
export function namesYoutube(data: unknown): boolean {
  return YOUTUBE_NAME.test(JSON.stringify(data ?? null));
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

/** Both spellings of YouTube a free-text platform column may hold. */
export const YOUTUBE_SPELLINGS = ['youtube', 'YOUTUBE'];

/**
 * `hiddenYoutubeNullableWhere` for stored performance rows: a manual import
 * writes `youtube` and the analytics sync writes `YOUTUBE` to the same column.
 */
export function hiddenYoutubePerformanceWhere(): {
  OR?: [{ platform: null }, { platform: { notIn: string[] } }];
} {
  return isYoutubeHiddenFrom()
    ? {
        OR: [{ platform: null }, { platform: { notIn: YOUTUBE_SPELLINGS } }],
      }
    : {};
}

/** Posts that are YouTube neither by their platform nor by their channel. */
function otherPlatformPostFilters(): Prisma.PostWhereInput[] {
  return [
    { OR: [{ platform: null }, { platform: { notIn: YOUTUBE_SPELLINGS } }] },
    {
      OR: [
        { credentialId: null },
        { credential: { is: { platform: { not: 'YOUTUBE' } } } },
      ],
    },
  ];
}

/**
 * For text about to be learned from: keeps only rows whose platform is known
 * and is not YouTube.
 */
export function knownOffYoutubeWhere(): { platform?: { notIn: string[] } } {
  return isYoutubeHiddenFrom()
    ? { platform: { notIn: YOUTUBE_SPELLINGS } }
    : {};
}

/** `knownOffYoutubeWhere` for posts, whose channel may name the platform. */
export function knownOffYoutubePostFilters(): Prisma.PostWhereInput[] {
  return isYoutubeHiddenFrom()
    ? [
        ...otherPlatformPostFilters(),
        { OR: [{ platform: { not: null } }, { credentialId: { not: null } }] },
      ]
    : [];
}

/** Leaves YouTube posts out for an outside caller, as a list for `AND`. */
export function hiddenYoutubePostFilters(): Prisma.PostWhereInput[] {
  return isYoutubeHiddenFrom() ? otherPlatformPostFilters() : [];
}

/**
 * Leaves YouTube posts out of a report to a linked chat channel, as a list for
 * `AND`. The delivery job has no caller, so this asks about the channel itself.
 */
export function hiddenYoutubeChatAppPostFilters(): Prisma.PostWhereInput[] {
  return isYoutubeHiddenFromChatApps() ? otherPlatformPostFilters() : [];
}

/**
 * Leaves tracked links out for an outside caller when the link or its post is
 * on YouTube.
 */
export function hiddenYoutubeLinkWhere(): {
  AND?: Prisma.TrackedLinkWhereInput[];
} {
  if (!isYoutubeHiddenFrom()) return {};
  return {
    AND: [
      { OR: [{ platform: null }, { platform: { notIn: YOUTUBE_SPELLINGS } }] },
      {
        OR: [
          { postId: null },
          { post: { is: { AND: otherPlatformPostFilters() } } },
        ],
      },
    ],
  };
}

/** Leaves out rows whose required channel is YouTube for an outside caller. */
export function hiddenYoutubeChannelWhere(): {
  credential?: { is: { platform: { not: 'YOUTUBE' } } };
} {
  return isYoutubeHiddenFrom()
    ? { credential: { is: { platform: { not: 'YOUTUBE' } } } }
    : {};
}

/**
 * `hiddenYoutubeWhere` for rows that keep the platform in their `data` JSON
 * column, as a list to spread into an `AND`. Rows without a platform stay in.
 */
export function hiddenYoutubeDataFilters(): Array<{
  OR: [
    { data: { equals: typeof Prisma.AnyNull; path: string[] } },
    { NOT: Array<{ data: { equals: string; path: string[] } }> },
  ];
}> {
  if (!isYoutubeHiddenFrom()) return [];
  const path = ['platform'];
  return [
    {
      OR: [
        { data: { equals: Prisma.AnyNull, path } },
        {
          NOT: YOUTUBE_SPELLINGS.map((equals) => ({ data: { equals, path } })),
        },
      ],
    },
  ];
}

/** The platform a creative pattern gets when its posts named none. */
const UNKNOWN_PATTERN_PLATFORM = 'all';

/**
 * `hiddenYoutubeDataFilters` for rows summed up from measured posts: one that
 * names no platform cannot be told apart from YouTube, so it is left out too.
 */
export function knownOffYoutubeDataFilters(): Array<{
  NOT: Array<{
    data: { equals: string | typeof Prisma.AnyNull; path: string[] };
  }>;
}> {
  if (!isYoutubeHiddenFrom()) return [];
  const path = ['platform'];
  return [Prisma.AnyNull, UNKNOWN_PATTERN_PLATFORM, ...YOUTUBE_SPELLINGS].map(
    (equals) => ({ NOT: [{ data: { equals, path } }] }),
  );
}

/**
 * The SQL twin of `hiddenYoutubeWhere` for raw queries: `AND <column> is not
 * YouTube` for an outside caller, nothing otherwise. Works on text and enum
 * columns and JSON paths alike; a null platform stays in.
 */
export function hiddenYoutubeSql(column: string): Prisma.Sql {
  return isYoutubeHiddenFrom()
    ? Prisma.sql`AND lower(COALESCE((${Prisma.raw(column)})::text, '')) <> 'youtube'`
    : Prisma.empty;
}

/**
 * `hiddenYoutubeSql` for the posts table itself, named by its alias: a post
 * without a platform still counts as YouTube when its channel is.
 */
export function hiddenYoutubePostRowSql(posts: string): Prisma.Sql {
  if (!isYoutubeHiddenFrom()) return Prisma.empty;
  const post = Prisma.raw(posts);
  return Prisma.sql`${hiddenYoutubeSql(`${posts}."platform"`)}
    AND NOT EXISTS (
      SELECT 1
      FROM "credentials" AS youtube_channel
      WHERE youtube_channel."id" = ${post}."credentialId"
        AND youtube_channel."organizationId" = ${post}."organizationId"
        AND lower(youtube_channel."platform"::text) = 'youtube'
    )`;
}

/**
 * `hiddenYoutubeSql` for a row that points at a post: leaves it out when the
 * organization's post is on YouTube by its platform or its channel.
 */
export function hiddenYoutubePostSql(
  postIdColumn: string,
  organizationId: string,
): Prisma.Sql {
  return isYoutubeHiddenFrom()
    ? Prisma.sql`AND NOT EXISTS (
        SELECT 1
        FROM "posts" AS youtube_post
        LEFT JOIN "credentials" AS youtube_channel
          ON youtube_channel."id" = youtube_post."credentialId"
          AND youtube_channel."organizationId" = youtube_post."organizationId"
        WHERE youtube_post."id" = ${Prisma.raw(postIdColumn)}
          AND youtube_post."organizationId" = ${organizationId}
          AND 'youtube' IN (
            lower(youtube_post."platform"::text),
            lower(youtube_channel."platform"::text)
          )
      )`
    : Prisma.empty;
}
