export enum SocialSourcePlatform {
  TWITTER = 'twitter',
  INSTAGRAM = 'instagram',
  TIKTOK = 'tiktok',
  /** Own-account history only (YouTube Data API); no public timeline collector. */
  YOUTUBE = 'youtube',
  /** Own-account history only (LinkedIn UGC posts); no public timeline collector. */
  LINKEDIN = 'linkedin',
  /** Keyword searches only ({@link SocialSourceType.SEARCH}); no timelines. */
  THREADS = 'threads',
}

/**
 * Platforms that can import what a connected account already published.
 * Threads is followed by keyword only, so it has no history to import.
 */
export const SOCIAL_HISTORY_IMPORT_PLATFORMS: ReadonlySet<string> = new Set(
  Object.values(SocialSourcePlatform).filter(
    (platform) => platform !== SocialSourcePlatform.THREADS,
  ),
);

export enum SocialSourceType {
  ACCOUNT = 'account',
  /** A connected account's curated home feed, separate from its own uploads. */
  TIMELINE = 'timeline',
  /** Container for single posts imported by URL — no sync cadence. */
  POST = 'post',
  /**
   * The brand's own connected account, auto-created when a credential is
   * connected. Its posts were published outside Genfeed and are imported to
   * seed the brand's performance dataset.
   */
  OWN_ACCOUNT = 'own-account',
  /**
   * A public X List: posts by every member of the list. The handle holds the
   * list id, and the display name holds the list's own name.
   */
  LIST = 'list',
  /**
   * A keyword search: newest public posts that contain a phrase. The handle
   * holds the phrase. Threads only.
   */
  SEARCH = 'search',
}

/** What a collected item is. Values match the Prisma enum. */
export enum SourcePostKind {
  POST = 'POST',
  REPLY = 'REPLY',
  QUOTE = 'QUOTE',
  THREAD_SEGMENT = 'THREAD_SEGMENT',
}

export enum SocialSourceHistoryImportStatus {
  SCHEDULED = 'scheduled',
  RUNNING = 'running',
  COMPLETED = 'completed',
  FAILED = 'failed',
  SKIPPED = 'skipped',
}

export enum ListeningSourcePlatform {
  TWITTER = 'twitter',
  REDDIT = 'reddit',
  HACKER_NEWS = 'hacker_news',
  INSTAGRAM = 'instagram',
  LINKEDIN = 'linkedin',
  YOUTUBE = 'youtube',
  THREADS = 'threads',
}

export enum ListeningEvidenceType {
  COMMENT = 'comment',
  MENTION = 'mention',
  POST = 'post',
  REPLY = 'reply',
  REVIEW = 'review',
}

export enum SourcePostActionType {
  DRAFT = 'draft',
  REPLY = 'reply',
  QUOTE = 'quote',
  /** Native X repost (retweet without commentary). Distinct from QUOTE. */
  REPOST = 'repost',
  REMIX = 'remix',
  SEND_TO_AGENT = 'send_to_agent',
}

export enum SourcePostContentType {
  TWEET = 'tweet',
  POST = 'post',
  REEL = 'reel',
  VIDEO = 'video',
}

/** Persisted snapshot sync states; kept separate from profile-history sync. */
export enum ConnectedTimelineSyncStatus {
  READY = 'ready',
  EMPTY = 'empty',
  NOT_SYNCED = 'not_synced',
  UNSUPPORTED = 'unsupported',
  RECONNECT = 'reconnect',
  ACCESS_REQUIRED = 'access_required',
  BUDGET_BLOCKED = 'budget_blocked',
  RATE_LIMITED = 'rate_limited',
  FAILED = 'failed',
  REFRESHING = 'refreshing',
}

export enum SourcePostNativeActionStatus {
  PENDING = 'pending',
  COMPLETED = 'completed',
  UNCERTAIN = 'uncertain',
  FAILED = 'failed',
}

/** Discovery follows stable channel IDs so renamed channels keep their history. */
export const STREAMER_CHANNELS = [
  { creator: 'xQc', name: 'xQc', id: 'UCmDTrq0LNgPodDOFZiSbsww' },
  { creator: 'xQc', name: 'xQc Clips', id: 'UCGmOuk25_FgwkH2HRAJIfqQ' },
  {
    creator: 'Asmongold',
    name: 'Asmongold TV',
    id: 'UCQeRaTukNYft1_6AZPACnog',
  },
  {
    creator: 'Asmongold',
    name: 'Asmongold Clips',
    id: 'UCMwJJL5FJFuTRT55ksbQ4GQ',
  },
] as const;

export function isStreamerChannel(source: {
  platform: string;
  sourceType: string;
  handle: string;
}): boolean {
  return (
    source.platform === SocialSourcePlatform.YOUTUBE &&
    source.sourceType === SocialSourceType.ACCOUNT &&
    STREAMER_CHANNELS.some((channel) => channel.id === source.handle)
  );
}
