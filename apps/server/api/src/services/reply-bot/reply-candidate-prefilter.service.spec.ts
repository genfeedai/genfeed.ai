import type { ReplyBotConfigDocument } from '@api/collections/reply-bot-configs/schemas/reply-bot-config.schema';
import { ReplyCandidatePrefilterService } from '@api/services/reply-bot/reply-candidate-prefilter.service';
import type { SocialContentData } from '@api/services/reply-bot/social-monitor.service';
import {
  ReplyBotPlatform,
  ReplyBotType,
  SocialContentType,
} from '@genfeedai/contracts';
import { asPrismaService } from '@libs/prisma/prisma.mock';

const makeContent = (
  overrides: Partial<SocialContentData> = {},
): SocialContentData => ({
  authorFollowersCount: 100,
  authorId: 'author-1',
  authorUsername: 'alice',
  contentType: SocialContentType.TWEET,
  contentUrl: 'https://x.com/alice/status/tweet-1',
  createdAt: new Date('2026-06-01T00:00:00.000Z'),
  hashtags: ['ai'],
  id: 'tweet-1',
  metrics: { comments: 3, likes: 10, shares: 2, views: 1000 },
  platform: ReplyBotPlatform.TWITTER,
  text: 'Useful AI workflow discussion',
  ...overrides,
});

const makeConfig = (
  filters: ReplyBotConfigDocument['filters'] = {},
): ReplyBotConfigDocument =>
  ({
    filters,
    id: 'bot-1',
    organizationId: 'org-1',
    type: ReplyBotType.REPLY_GUY,
  }) as unknown as ReplyBotConfigDocument;

describe('ReplyCandidatePrefilterService', () => {
  let service: ReplyCandidatePrefilterService;
  /** The organization's connected accounts, of every brand. */
  let accounts: Record<string, string>[];

  beforeEach(() => {
    accounts = [];
    service = new ReplyCandidatePrefilterService(
      asPrismaService({
        credential: { findMany: vi.fn(async () => accounts) },
      }),
    );
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-06-01T01:00:00.000Z'));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('deduplicates candidates by canonical target before generation', async () => {
    const result = await service.prefilter(
      [
        makeContent({ id: 'tweet-1' }),
        makeContent({ id: 'tweet-1' }),
        makeContent({
          contentUrl: 'https://x.com/bob/status/tweet-3',
          id: 'tweet-3',
        }),
      ],
      {
        botConfig: makeConfig(),
        botType: ReplyBotType.REPLY_GUY,
        credential: { accessToken: 'token', username: 'brand' },
        organizationId: 'org-1',
        platform: ReplyBotPlatform.TWITTER,
      },
    );

    expect(result.candidates).toHaveLength(2);
    expect(result.skipped).toBe(1);
    expect(result.skipCounts.duplicate).toBe(1);
  });

  it.each([
    [ReplyBotType.COMMENT_RESPONDER, ['customer']],
    [ReplyBotType.REPLY_GUY, ['customer']],
    // A person chose whom a monitor watches.
    [ReplyBotType.ACCOUNT_MONITOR, ['sister-id', 'x', 'customer']],
  ])(
    'a %s bot answers %j when another brand of the organization writes',
    async (botType, answered) => {
      accounts = [{ externalHandle: '@SisterBrand', externalId: 'sister-id' }];
      const from = (authorId: string, authorUsername: string) =>
        makeContent({
          authorId,
          authorUsername,
          contentUrl: `https://x.com/${authorUsername}/status/${authorId}`,
          id: `tweet-${authorId}`,
        });
      const result = await service.prefilter(
        [
          from('sister-id', 'renamed'),
          from('x', 'sisterbrand'),
          from('customer', 'customer'),
        ],
        {
          botConfig: makeConfig(),
          botType,
          credential: { accessToken: 'token', username: 'brand' },
          organizationId: 'org-1',
          platform: ReplyBotPlatform.TWITTER,
        },
      );

      expect(result.candidates.map((item) => item.authorId)).toEqual(answered);
    },
  );

  it('offers no candidate when the account lookup fails', async () => {
    const failing = new ReplyCandidatePrefilterService(
      asPrismaService({
        credential: {
          findMany: vi.fn().mockRejectedValue(new Error('no database')),
        },
      }),
    );

    await expect(
      failing.prefilter([makeContent()], {
        botConfig: makeConfig(),
        botType: ReplyBotType.COMMENT_RESPONDER,
        credential: { accessToken: 'token', username: 'brand' },
        organizationId: 'org-1',
        platform: ReplyBotPlatform.TWITTER,
      }),
    ).rejects.toThrow('no database');
  });

  it('applies author, URL, keyword, freshness, and quality exclusions', async () => {
    const result = await service.prefilter(
      [
        makeContent({ authorUsername: 'blocked' }),
        makeContent({
          contentUrl: 'https://spam.test/post',
          id: 'tweet-2',
        }),
        makeContent({ id: 'tweet-3', text: 'Crypto workflow spam' }),
        makeContent({
          createdAt: new Date('2026-05-31T00:00:00.000Z'),
          id: 'tweet-4',
        }),
        makeContent({ authorFollowersCount: 3, id: 'tweet-5' }),
        makeContent({
          contentUrl: 'https://x.com/alice/status/tweet-6',
          id: 'tweet-6',
          text: 'Thoughtful AI launch workflow breakdown',
        }),
      ],
      {
        botConfig: makeConfig({
          excludeAuthors: ['blocked'],
          excludeKeywords: ['crypto'],
          excludeUrls: ['spam.test'],
          includeKeywords: ['workflow'],
          maxAgeHours: 2,
          minFollowers: 10,
          minTextLength: 10,
        }),
        botType: ReplyBotType.REPLY_GUY,
        credential: { accessToken: 'token', username: 'brand' },
        organizationId: 'org-1',
        platform: ReplyBotPlatform.TWITTER,
      },
    );

    expect(result.candidates.map((candidate) => candidate.id)).toEqual([
      'tweet-6',
    ]);
    expect(result.skipCounts.excluded_author).toBe(1);
    expect(result.skipCounts.excluded_url).toBe(1);
    expect(result.skipCounts.excluded_keyword).toBe(1);
    expect(result.skipCounts.too_old).toBe(1);
    expect(result.skipCounts.followers_too_low).toBe(1);
  });

  it('adds available thread and engagement context to accepted candidates', async () => {
    const result = await service.prefilter(
      [
        makeContent({
          inReplyToId: 'parent-1',
          parentContentId: 'thread-1',
        }),
      ],
      {
        botConfig: makeConfig(),
        botType: ReplyBotType.COMMENT_RESPONDER,
        credential: { accessToken: 'token', username: 'brand' },
        organizationId: 'org-1',
        platform: ReplyBotPlatform.TWITTER,
      },
    );

    expect(result.candidates).toHaveLength(1);
    expect(result.candidates[0].replyContext).toContain(
      'Parent content ID: thread-1',
    );
    expect(result.candidates[0].replyContext).toContain(
      'In reply to ID: parent-1',
    );
    expect(result.candidates[0].replyContext).toContain(
      'Engagement: likes 10, comments 3, shares 2, views 1000',
    );
  });

  it.each([
    ['X', ReplyBotPlatform.TWITTER, {}, 23, 25],
    ['YouTube', ReplyBotPlatform.YOUTUBE, {}, 47, 49],
    [
      'a bot with its own limit',
      ReplyBotPlatform.TWITTER,
      { maxAgeHours: 72 },
      71,
      73,
    ],
  ])(
    'limits the age of what it answers for %s',
    async (_case, platform, filters, freshHours, oldHours) => {
      const hoursAgo = (hours: number) =>
        new Date(Date.now() - hours * 60 * 60 * 1000);
      const result = await service.prefilter(
        [
          makeContent({
            createdAt: hoursAgo(freshHours),
            id: 'fresh',
            platform,
          }),
          makeContent({ createdAt: hoursAgo(oldHours), id: 'old', platform }),
        ],
        {
          botConfig: makeConfig(filters),
          botType: ReplyBotType.COMMENT_RESPONDER,
          credential: { accessToken: 'token', username: 'brand' },
          organizationId: 'org-1',
          platform,
        },
      );

      expect(result.candidates.map((candidate) => candidate.id)).toEqual([
        'fresh',
      ]);
      expect(result.skipCounts).toEqual({ too_old: 1 });
    },
  );
});
