import { cleanYouTubeLinksInText } from '@helpers/utm/youtube-url.helper';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { CallerUtil } from '@libs/utils/caller/caller.util';
import { EncryptionUtil } from '@libs/utils/encryption/encryption.util';
import { TwitterApi } from 'twitter-api-v2';

export type TwitterInboxTweet = {
  authorAvatarUrl?: string;
  authorId?: string;
  authorName?: string;
  authorUsername?: string;
  conversationId: string;
  createdAt: Date;
  inReplyToId: string | null;
  /** The connected account wrote it: a reply to store as sent. */
  isOwn?: boolean;
  text: string;
  tweetId: string;
};

type TwitterInboxDmMessage = {
  createdAt: Date;
  messageId: string;
  senderId?: string;
  senderName?: string;
  senderUsername?: string;
  text: string;
};

type TwitterInboxDmThread = {
  conversationId: string;
  messages: TwitterInboxDmMessage[];
  participantExternalId?: string;
  participantName?: string;
  participantUsername?: string;
};

export type TwitterDirectMessageListing = {
  nextToken?: string;
  threads: TwitterInboxDmThread[];
};

type TwitterUserInclude = {
  id: string;
  name?: string;
  profile_image_url?: string;
  username?: string;
};

type TwitterMentionsResponse = {
  data?: Array<{
    author_id?: string;
    conversation_id?: string;
    created_at?: string;
    id: string;
    in_reply_to_user_id?: string;
    referenced_tweets?: Array<{ id: string; type: string }>;
    text?: string;
  }>;
  includes?: { users?: TwitterUserInclude[] };
  meta?: { next_token?: string };
};

export interface XConversationWindow {
  conversationIds: readonly string[];
  /** Inclusive, whole seconds. */
  from: Date;
  /** Page size; X takes 10 to 100. */
  limit: number;
  /** Exclusive, at least ten seconds ago. */
  to: Date;
}

export interface XConversationRepliesPage {
  /** Posts X returned and charges for, including ones not kept. */
  billedPosts: number;
  /** Authors X returned with them. */
  billedUsers: number;
  hasMore: boolean;
  /** When the oldest returned reply was written. */
  oldestAt: Date | null;
  tweets: TwitterInboxTweet[];
}

export interface TwitterMentionsPage {
  /** Present when X has another (older) page for the same query. */
  nextToken?: string;
  tweets: TwitterInboxTweet[];
}

type TwitterDmEventsResponse = {
  data?: Array<{
    created_at?: string;
    dm_conversation_id?: string;
    event_type?: string;
    id?: string;
    sender_id?: string;
    text?: string;
  }>;
  includes?: { users?: TwitterUserInclude[] };
  meta?: { next_token?: string; result_count?: number };
};

type TwitterReply = {
  authorId?: string;
  authorName?: string;
  authorUsername?: string;
  createdAt?: Date;
  id: string;
  inReplyToId: string | null;
  inReplyToUserId?: string;
  text: string;
};

type ResolveTwitterCredential = (
  organizationId: string,
  brandId: string,
  credentialId?: string,
) => Promise<{ accessToken?: string | null; externalId?: string | null }>;

type GetTweetReplies = (
  tweetId: string,
  options: { accessToken: string; maxResults?: number; sinceId?: string },
) => Promise<TwitterReply[]>;

function requireString(
  value: string | null | undefined,
  field: string,
): string {
  if (!value) {
    throw new Error(`Twitter credential is missing ${field}`);
  }
  return value;
}

function toGraphDate(value?: string): Date {
  const parsed = value ? new Date(value) : new Date();
  return Number.isNaN(parsed.getTime()) ? new Date() : parsed;
}

/** Recent search covers seven days; the margin keeps a slow request inside. */
const RECENT_SEARCH_WINDOW_MS = (7 * 24 - 1) * 60 * 60 * 1000;

/** X takes whole seconds only. */
function toXTime(date: Date): string {
  return `${date.toISOString().slice(0, 19)}Z`;
}

/** The account answering itself continues its own thread, which stays a post. */
function isOwnThreadSegment(
  authorId: string | undefined,
  inReplyToUserId: string | undefined,
  accountId: string,
): boolean {
  return authorId === accountId && inReplyToUserId === accountId;
}

function toInboxTweets(
  result: TwitterMentionsResponse,
  accountId: string,
  isOwnKept = false,
): TwitterInboxTweet[] {
  const usersById = new Map(
    (result.includes?.users ?? []).map((user) => [user.id, user]),
  );

  return (result.data ?? []).flatMap((tweet) => {
    const isOwn = tweet.author_id === accountId;
    if (
      !tweet.id ||
      !tweet.text ||
      (isOwn && !isOwnKept) ||
      isOwnThreadSegment(tweet.author_id, tweet.in_reply_to_user_id, accountId)
    ) {
      return [];
    }
    const author = usersById.get(tweet.author_id ?? '');
    const repliedTo = tweet.referenced_tweets?.find(
      (reference) => reference.type === 'replied_to',
    );
    return [
      {
        authorAvatarUrl: author?.profile_image_url,
        authorId: tweet.author_id,
        authorName: author?.name,
        authorUsername: author?.username,
        conversationId: tweet.conversation_id ?? tweet.id,
        createdAt: toGraphDate(tweet.created_at),
        inReplyToId: repliedTo?.id ?? null,
        ...(isOwn ? { isOwn } : {}),
        text: tweet.text,
        tweetId: tweet.id,
      },
    ];
  });
}

function toInboxDmThreads(
  result: TwitterDmEventsResponse,
  accountId: string,
): TwitterInboxDmThread[] {
  const usersById = new Map(
    (result.includes?.users ?? []).map((user) => [user.id, user]),
  );
  const threads = new Map<string, TwitterInboxDmThread>();

  for (const event of result.data ?? []) {
    if (
      !event.id ||
      !event.dm_conversation_id ||
      !event.text ||
      event.sender_id === accountId
    ) {
      continue;
    }
    const sender = usersById.get(event.sender_id ?? '');
    const message: TwitterInboxDmMessage = {
      createdAt: toGraphDate(event.created_at),
      messageId: event.id,
      senderId: event.sender_id,
      senderName: sender?.name,
      senderUsername: sender?.username,
      text: event.text,
    };
    const existing = threads.get(event.dm_conversation_id);
    if (existing) {
      existing.messages.push(message);
    } else {
      threads.set(event.dm_conversation_id, {
        conversationId: event.dm_conversation_id,
        messages: [message],
        participantExternalId: event.sender_id,
        participantName: sender?.name,
        participantUsername: sender?.username,
      });
    }
  }

  return [...threads.values()];
}

export class TwitterInboxService {
  constructor(
    private readonly loggerService: LoggerService,
    private readonly resolveCredential: ResolveTwitterCredential,
    private readonly getTweetReplies: GetTweetReplies,
    private readonly resolveMentionsCredential: ResolveTwitterCredential,
  ) {}

  @Traced()
  async listMentions(
    organizationId: string,
    brandId: string,
    options: { limit?: number; sinceId?: string } = {},
    credentialId?: string,
  ): Promise<TwitterInboxTweet[]> {
    const page = await this.listMentionsPage(
      organizationId,
      brandId,
      options,
      credentialId,
    );
    return page.tweets;
  }

  /**
   * One page of mentions, newest first. Pass `paginationToken` from the
   * previous page's `nextToken` to read older mentions for the same query.
   */
  @Traced()
  async listMentionsPage(
    organizationId: string,
    brandId: string,
    options: {
      limit?: number;
      paginationToken?: string;
      sinceId?: string;
    } = {},
    credentialId?: string,
  ): Promise<TwitterMentionsPage> {
    const caller = `TwitterService ${CallerUtil.getCallerName()}`;
    const credential = await this.resolveMentionsCredential(
      organizationId,
      brandId,
      credentialId,
    );
    const accessToken = EncryptionUtil.decrypt(
      requireString(credential.accessToken, 'accessToken'),
    );
    const userId = requireString(credential.externalId, 'externalId');
    const client = new TwitterApi(accessToken);

    try {
      const params: Record<string, string | number> = {
        expansions: 'author_id',
        max_results: Math.min(Math.max(options.limit ?? 25, 5), 100),
        'tweet.fields':
          'author_id,created_at,conversation_id,referenced_tweets,in_reply_to_user_id',
        'user.fields': 'username,name,profile_image_url',
      };
      if (options.sinceId) {
        params.since_id = options.sinceId;
      }
      if (options.paginationToken) {
        params.pagination_token = options.paginationToken;
      }
      const response = (await client.v2.get(
        `users/${userId}/mentions`,
        params,
      )) as TwitterMentionsResponse;
      const tweets = toInboxTweets(response, userId);
      this.loggerService.log(`${caller} found ${tweets.length} mentions`, {
        hasNextPage: Boolean(response.meta?.next_token),
        sinceId: options.sinceId,
        userId,
      });
      return {
        ...(response.meta?.next_token
          ? { nextToken: response.meta.next_token }
          : {}),
        tweets,
      };
    } catch (error: unknown) {
      this.loggerService.error(`${caller} failed`, error);
      throw error;
    }
  }

  @Traced()
  async listPostReplies(
    organizationId: string,
    brandId: string,
    tweetId: string,
    options: { limit?: number; sinceId?: string } = {},
    credentialId?: string,
  ): Promise<TwitterInboxTweet[]> {
    const credential = await this.resolveCredential(
      organizationId,
      brandId,
      credentialId,
    );
    const accessToken = EncryptionUtil.decrypt(
      requireString(credential.accessToken, 'accessToken'),
    );
    const accountId = requireString(credential.externalId, 'externalId');
    const replies = await this.getTweetReplies(tweetId, {
      accessToken,
      maxResults: options.limit,
      sinceId: options.sinceId,
    });

    return replies.flatMap((reply) =>
      isOwnThreadSegment(reply.authorId, reply.inReplyToUserId, accountId)
        ? []
        : [
            {
              authorId: reply.authorId,
              authorName: reply.authorName,
              authorUsername: reply.authorUsername,
              conversationId: tweetId,
              createdAt: reply.createdAt ?? new Date(),
              inReplyToId: reply.inReplyToId,
              ...(reply.authorId === accountId ? { isOwn: true } : {}),
              text: reply.text,
              tweetId: reply.id,
            } satisfies TwitterInboxTweet,
          ],
    );
  }

  /**
   * One page of the replies in several of the account's conversations, newest
   * first. X keeps seven days in recent search; an older window is read from the
   * full archive, at the same price per post.
   */
  @Traced()
  async listConversationReplies(
    organizationId: string,
    brandId: string,
    window: XConversationWindow,
    credentialId?: string,
  ): Promise<XConversationRepliesPage> {
    const credential = await this.resolveCredential(
      organizationId,
      brandId,
      credentialId,
    );
    const accessToken = EncryptionUtil.decrypt(
      requireString(credential.accessToken, 'accessToken'),
    );
    const accountId = requireString(credential.externalId, 'externalId');
    const isRecent =
      window.from.getTime() > Date.now() - RECENT_SEARCH_WINDOW_MS;
    const response = (await new TwitterApi(accessToken).v2.get(
      isRecent ? 'tweets/search/recent' : 'tweets/search/all',
      {
        end_time: toXTime(window.to),
        expansions: 'author_id',
        max_results: Math.min(Math.max(window.limit, 10), 100),
        query: `is:reply (${window.conversationIds
          .map((id) => `conversation_id:${id}`)
          .join(' OR ')})`,
        start_time: toXTime(window.from),
        'tweet.fields':
          'author_id,created_at,conversation_id,referenced_tweets,in_reply_to_user_id',
        'user.fields': 'username,name,profile_image_url',
      },
    )) as TwitterMentionsResponse;
    const returned = response.data ?? [];
    const times = returned.flatMap((tweet) =>
      tweet.created_at ? [Date.parse(tweet.created_at)] : [],
    );
    return {
      billedPosts: returned.length,
      billedUsers: response.includes?.users?.length ?? 0,
      hasMore: Boolean(response.meta?.next_token),
      oldestAt: times.length > 0 ? new Date(Math.min(...times)) : null,
      tweets: toInboxTweets(response, accountId, true),
    };
  }

  @Traced()
  async listDirectMessages(
    organizationId: string,
    brandId: string,
    options: { limit?: number; paginationToken?: string } = {},
    credentialId?: string,
  ): Promise<TwitterDirectMessageListing> {
    const caller = `TwitterService ${CallerUtil.getCallerName()}`;
    const credential = await this.resolveCredential(
      organizationId,
      brandId,
      credentialId,
    );
    const accessToken = EncryptionUtil.decrypt(
      requireString(credential.accessToken, 'accessToken'),
    );
    const accountId = requireString(credential.externalId, 'externalId');
    const client = new TwitterApi(accessToken);

    try {
      const params: Record<string, string | number> = {
        'dm_event.fields':
          'id,text,event_type,dm_conversation_id,sender_id,created_at',
        event_types: 'MessageCreate',
        expansions: 'sender_id',
        max_results: Math.min(Math.max(options.limit ?? 25, 1), 100),
        'user.fields': 'username,name',
      };
      if (options.paginationToken) {
        params.pagination_token = options.paginationToken;
      }
      const response = (await client.v2.get(
        'dm_events',
        params,
      )) as TwitterDmEventsResponse;
      const threads = toInboxDmThreads(response, accountId);
      const nextToken = response.meta?.next_token;
      this.loggerService.log(`${caller} found ${threads.length} DM threads`, {
        accountId,
        paginationToken: options.paginationToken,
      });
      return nextToken ? { nextToken, threads } : { threads };
    } catch (error: unknown) {
      this.loggerService.error(`${caller} failed`, error);
      throw error;
    }
  }

  @Traced()
  async sendCommentReplyDm(
    organizationId: string,
    brandId: string,
    recipientId: string,
    message: string,
    credentialId?: string,
  ): Promise<void> {
    const url = `TwitterService ${CallerUtil.getCallerName()}`;

    try {
      const credential = await this.resolveCredential(
        organizationId,
        brandId,
        credentialId,
      );
      const accessToken = EncryptionUtil.decrypt(
        requireString(credential.accessToken, 'accessToken'),
      );
      await new TwitterApi(accessToken).v2.sendDmInConversation(recipientId, {
        text: cleanYouTubeLinksInText(message),
      });
      this.loggerService.log(`${url} success`, { recipientId });
    } catch (error: unknown) {
      this.loggerService.error(`${url} failed`, error);
      throw error;
    }
  }
}
