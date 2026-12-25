import {
  ArticleCategory,
  IngredientCategory,
  Platform,
  PostFormat,
  PostStatus,
} from '@genfeedai/contracts';
import type {
  ICredential,
  IPost,
  IReleaseGroup,
} from '@genfeedai/contracts/interfaces';
import type { Article } from '@models/content/article.model';
import type { Newsletter } from '@models/content/newsletter.model';
import { describe, expect, it } from 'vitest';
import {
  collectPublishingReleasePages,
  createPublishingContentLibraryItems,
  filterPublishingContentLibraryItems,
  formatPublishingContentFormat,
  getInFlightPublishingIds,
  hasPublishingInFlight,
  MAX_COLLECTED_RELEASE_PAGES,
  type PublishingContentLibraryItem,
  parsePublishingContentSort,
  sortPublishingContentLibraryItems,
} from '@/features/posts/library/publishing-content-library.helpers';

const collections = {
  articles: [
    {
      category: ArticleCategory.TUTORIAL,
      createdAt: '2026-08-07T10:00:00.000Z',
      id: 'article-1',
      label: 'Launch guide',
      status: 'PUBLISHED',
      summary: 'A long-form launch plan',
    } as Article,
    {
      category: ArticleCategory.X_ARTICLE,
      createdAt: '2026-08-04T10:00:00.000Z',
      id: 'article-2',
      label: 'X field notes',
      status: 'DRAFT',
      summary: 'A long post for X',
    } as Article,
  ],
  newsletters: [
    {
      createdAt: '2026-08-06T10:00:00.000Z',
      id: 'newsletter-1',
      label: 'Founder weekly',
      status: 'ready_for_review',
      summary: 'This week in operations',
      topic: 'Operations',
    } as Newsletter,
  ],
  posts: [
    {
      createdAt: '2026-08-08T10:00:00.000Z',
      description: '<p>Social launch copy</p>',
      id: 'post-1',
      platform: Platform.INSTAGRAM,
      status: PostStatus.SCHEDULED,
    } as IPost,
  ],
};

describe('publishing content library federation', () => {
  it('normalizes all three canonical content types and sorts them newest first', () => {
    const items = createPublishingContentLibraryItems(collections);

    expect(
      items.map(({ channel, id, status, type }) => ({
        channel,
        id,
        status,
        type,
      })),
    ).toEqual([
      {
        channel: Platform.INSTAGRAM,
        id: 'post-1',
        status: PostStatus.SCHEDULED,
        type: 'post',
      },
      {
        channel: 'web',
        id: 'article-1',
        status: 'published',
        type: 'article',
      },
      {
        channel: 'email',
        id: 'newsletter-1',
        status: 'ready_for_review',
        type: 'newsletter',
      },
      {
        channel: Platform.TWITTER,
        id: 'article-2',
        status: 'draft',
        type: 'article',
      },
    ]);
  });

  it('merges publishing jobs without duplicating their post targets and keeps empty drafts', () => {
    const releases = [
      {
        id: 'group-1',
        title: 'Scheduled launch',
        createdAt: '2026-08-09T10:00:00Z',
        status: 'scheduled',
        targets: [{ id: 'post-1', platform: Platform.INSTAGRAM }],
      },
      {
        id: 'group-2',
        title: 'New draft',
        createdAt: '2026-08-10T10:00:00Z',
        status: 'draft',
        targets: [],
      },
    ] as unknown as IReleaseGroup[];
    const items = createPublishingContentLibraryItems({
      ...collections,
      releases,
    });
    expect(items.map((item) => item.id)).not.toContain('post-1');
    expect(
      items.filter((item) => item.type === 'post').map((item) => item.id),
    ).toEqual(['group-2', 'group-1']);
  });

  it('strips stored HTML out of release titles', () => {
    const items = createPublishingContentLibraryItems({
      articles: [],
      newsletters: [],
      posts: [],
      releases: [
        {
          baseContent: '<p>AI content is taking over!</p>',
          createdAt: '2026-08-11T10:00:00Z',
          id: 'group-html',
          status: 'paused',
          title: '<p>AI content is taking over! Manual content...</p>',
        } as IReleaseGroup,
      ],
    });

    expect(items[0]?.title).toBe(
      'AI content is taking over! Manual content...',
    );
    expect(items[0]?.summary).toBe('AI content is taking over!');
  });

  it('normalizes public posts to the same published status used by articles', () => {
    const items = createPublishingContentLibraryItems({
      ...collections,
      posts: [{ ...collections.posts[0], status: PostStatus.PUBLIC }],
    });
    expect(
      filterPublishingContentLibraryItems(items, {
        channel: 'all',
        search: '',
        status: ['published'],
      }),
    ).toHaveLength(2);
  });

  it('lists a provider draft with the drafts and flags it, not as published', () => {
    const items = createPublishingContentLibraryItems({
      ...collections,
      articles: [],
      newsletters: [],
      posts: [
        {
          createdAt: '2026-08-08T10:00:00.000Z',
          id: 'inbox-post',
          isProviderDraft: true,
          platform: Platform.TIKTOK,
          status: PostStatus.PUBLIC,
        } as IPost,
        {
          createdAt: '2026-08-07T12:00:00.000Z',
          id: 'dev-draft',
          isProviderDraft: true,
          platform: Platform.DEV_TO,
          status: PostStatus.PUBLIC,
        } as IPost,
        {
          createdAt: '2026-08-07T10:00:00.000Z',
          id: 'live-post',
          platform: Platform.TIKTOK,
          status: PostStatus.PUBLIC,
        } as IPost,
      ],
    });

    expect(
      items.map(({ id, isProviderDraft, status }) => ({
        id,
        isProviderDraft,
        status,
      })),
    ).toEqual([
      { id: 'inbox-post', isProviderDraft: true, status: 'draft' },
      { id: 'dev-draft', isProviderDraft: true, status: 'draft' },
      { id: 'live-post', isProviderDraft: false, status: 'published' },
    ]);
  });

  it('flags a release whose every target is a TikTok Inbox delivery', () => {
    const release = (targets: Array<{ isProviderDraft?: boolean }>) =>
      ({
        createdAt: '2026-08-09T10:00:00Z',
        id: 'group-inbox',
        status: 'draft',
        targets: targets.map((target, index) => ({
          id: `t${index}`,
          platform: Platform.TIKTOK,
          ...target,
        })),
        title: 'Inbox release',
      }) as unknown as IReleaseGroup;
    const flagOf = (releases: IReleaseGroup[]) =>
      createPublishingContentLibraryItems({
        articles: [],
        newsletters: [],
        posts: [],
        releases,
      })[0]?.isProviderDraft;

    expect(flagOf([release([{ isProviderDraft: true }])])).toBe(true);
    expect(
      flagOf([
        release([{ isProviderDraft: true }, { isProviderDraft: false }]),
      ]),
    ).toBe(false);
  });

  it('dates a release as removed only once every channel lost its post', () => {
    const gone = '2026-12-23T12:00:00.000Z';
    const later = '2026-12-24T12:00:00.000Z';
    const flagOf = (...removedAt: Array<string | null>) =>
      createPublishingContentLibraryItems({
        articles: [],
        newsletters: [],
        posts: [],
        releases: [
          {
            createdAt: '2026-12-01T10:00:00Z',
            id: 'group-removed',
            status: 'published',
            targets: removedAt.map((removedFromPlatformAt, index) => ({
              id: `t${index}`,
              platform: Platform.INSTAGRAM,
              removedFromPlatformAt,
            })),
            title: 'Release',
          } as unknown as IReleaseGroup,
        ],
      })[0]?.removedFromPlatformAt;

    expect(flagOf(gone, later)).toBe(later);
    expect(flagOf(gone, null)).toBeNull();
    expect(flagOf(null)).toBeNull();
  });

  it('applies type, channel, lifecycle, and search filters together', () => {
    const items = createPublishingContentLibraryItems(collections);

    expect(
      filterPublishingContentLibraryItems(items, {
        channel: 'web',
        search: 'launch',
        status: 'published',
        type: 'article',
      }).map((item) => item.id),
    ).toEqual(['article-1']);

    expect(
      filterPublishingContentLibraryItems(items, {
        channel: 'email',
        search: 'instagram',
        status: 'ready_for_review',
        type: 'newsletter',
      }),
    ).toEqual([]);
  });

  it('filters by a connected account id', () => {
    const items = createPublishingContentLibraryItems(collections).map(
      (item, index) =>
        index === 0
          ? {
              ...item,
              accounts: [
                {
                  id: 'cred-1',
                  label: '@genfeedai',
                  platform: 'twitter',
                },
              ],
            }
          : item,
    );

    expect(
      filterPublishingContentLibraryItems(items, {
        channel: 'account:cred-1',
        search: '',
        status: [],
      }).map((item) => item.id),
    ).toEqual([items[0]?.id]);
  });

  it('tags only non-plain formats and leaves plain posts untagged', () => {
    const items = createPublishingContentLibraryItems({
      articles: collections.articles,
      newsletters: collections.newsletters,
      posts: [
        {
          createdAt: '2026-08-08T10:00:00.000Z',
          description: 'Plain',
          format: PostFormat.STANDARD,
          id: 'plain',
          platform: Platform.TWITTER,
        },
        {
          createdAt: '2026-08-08T09:00:00.000Z',
          description: 'Thread',
          format: PostFormat.THREAD,
          id: 'thread',
          platform: Platform.TWITTER,
        },
        {
          createdAt: '2026-08-08T08:00:00.000Z',
          description: 'Long',
          format: PostFormat.LONG_FORM,
          id: 'long',
          platform: Platform.TWITTER,
        },
        {
          createdAt: '2026-08-08T07:00:00.000Z',
          description: 'Clip',
          id: 'clip',
          ingredients: [{ category: IngredientCategory.VIDEO }],
          platform: Platform.INSTAGRAM,
        },
      ] as unknown as IPost[],
    });
    const formats = Object.fromEntries(
      items.map((item) => [item.id, item.format]),
    );

    expect(formats).toMatchObject({
      'article-1': 'article',
      clip: 'video',
      long: 'long-post',
      'newsletter-1': 'newsletter',
      thread: 'thread',
    });
    expect(formats.plain).toBeUndefined();
    expect(formatPublishingContentFormat('long-post')).toBe('Long post');
  });

  it('carries the target account of a post for the avatar stack', () => {
    const items = createPublishingContentLibraryItems({
      articles: [],
      newsletters: [],
      posts: [
        {
          createdAt: '2026-08-08T10:00:00.000Z',
          credential: {
            externalAvatar: 'https://cdn.example/avatar.png',
            externalHandle: 'acme',
            id: 'cred-1',
            platform: Platform.TWITTER,
          },
          description: 'Hello',
          id: 'post-1',
          platform: Platform.TWITTER,
        },
      ] as unknown as IPost[],
    });

    expect(items[0]?.accounts).toEqual([
      {
        avatarUrl: 'https://cdn.example/avatar.png',
        handle: 'acme',
        id: 'cred-1',
        name: null,
        platform: Platform.TWITTER,
      },
    ]);
  });

  it.each([
    [
      'a post video',
      { ingredients: [{ category: IngredientCategory.VIDEO, id: 'clip-1' }] },
      {
        ingredient: { category: IngredientCategory.VIDEO, id: 'clip-1' },
        isVideo: true,
      },
    ],
    [
      'a post image',
      { ingredients: [{ category: IngredientCategory.IMAGE, id: 'img-1' }] },
      {
        ingredient: { category: IngredientCategory.IMAGE, id: 'img-1' },
        isVideo: false,
      },
    ],
    ['a text-only post', { ingredients: [] }, null],
  ])('shows the first media item of %s', (_case, fields, expected) => {
    const items = createPublishingContentLibraryItems({
      articles: [],
      newsletters: [],
      posts: [
        {
          createdAt: '2026-08-08T10:00:00.000Z',
          description: 'Hello',
          id: 'post-1',
          platform: Platform.TIKTOK,
          ...fields,
        },
      ] as unknown as IPost[],
    });

    expect(items[0]?.media).toEqual(expected);
  });

  it.each([
    [
      'its first media URL',
      [
        {
          assetId: 'b',
          kind: 'image',
          order: 1,
          url: 'https://cdn.example/b.jpg',
        },
        {
          assetId: 'a',
          kind: 'video',
          order: 0,
          url: 'https://cdn.example/a.jpg',
        },
      ],
      { isVideo: true, url: 'https://cdn.example/a.jpg' },
    ],
    ['the text mark when it has no media', [], null],
  ])('gives a release %s', (_case, media, expected) => {
    const items = createPublishingContentLibraryItems({
      articles: [],
      newsletters: [],
      posts: [],
      releases: [
        {
          createdAt: '2026-08-08T10:00:00.000Z',
          id: 'release-1',
          media,
          status: 'draft',
          targets: [],
          title: 'Launch',
        },
      ] as unknown as IReleaseGroup[],
    });

    expect(items[0]?.media).toEqual(expected);
  });
  it('shows the first image of a release from the post that carries its assets', () => {
    const items = createPublishingContentLibraryItems({
      articles: [],
      newsletters: [],
      posts: [
        {
          createdAt: '2026-08-08T10:00:00.000Z',
          description: 'Winter carousel',
          id: 'post-1',
          ingredients: [
            { category: IngredientCategory.IMAGE, id: 'asset-1' },
            { category: IngredientCategory.IMAGE, id: 'asset-2' },
          ],
          platform: Platform.INSTAGRAM,
        },
      ] as unknown as IPost[],
      releases: [
        {
          createdAt: '2026-08-08T10:00:00.000Z',
          id: 'release-1',
          media: [
            { assetId: 'asset-2', kind: 'image', order: 1 },
            { assetId: 'asset-1', kind: 'image', order: 0 },
          ],
          status: 'published',
          targets: [{ id: 'post-1', platform: Platform.INSTAGRAM }],
          title: 'Winter carousel',
        },
      ] as unknown as IReleaseGroup[],
    });

    expect(items[0]?.media).toEqual({
      ingredient: { category: IngredientCategory.IMAGE, id: 'asset-1' },
      isVideo: false,
    });
  });

  it('shows the first image of a lone post the API projects as a release with no media', () => {
    const items = createPublishingContentLibraryItems({
      articles: [],
      newsletters: [],
      posts: [
        {
          createdAt: '2026-08-08T10:00:00.000Z',
          description: 'Winter carousel',
          id: 'post-1',
          ingredients: [
            { category: IngredientCategory.IMAGE, id: 'asset-1' },
            { category: IngredientCategory.IMAGE, id: 'asset-2' },
          ],
          platform: Platform.INSTAGRAM,
        },
      ] as unknown as IPost[],
      releases: [
        {
          createdAt: '2026-08-08T10:00:00.000Z',
          id: 'post-1',
          media: [],
          status: 'published',
          targets: [{ id: 'post-1', platform: Platform.INSTAGRAM }],
          title: 'Winter carousel',
        },
      ] as unknown as IReleaseGroup[],
    });

    expect(items).toHaveLength(1);
    expect(items[0]?.media).toEqual({
      ingredient: { category: IngredientCategory.IMAGE, id: 'asset-1' },
      isVideo: false,
    });
  });

  it('skips a deleted ingredient when picking the first image', () => {
    const items = createPublishingContentLibraryItems({
      articles: [],
      newsletters: [],
      posts: [
        {
          createdAt: '2026-08-08T10:00:00.000Z',
          description: 'Rooftop carousel',
          id: 'post-1',
          ingredients: [
            { category: IngredientCategory.IMAGE, id: 'gone', isDeleted: true },
            {
              category: IngredientCategory.IMAGE,
              id: 'live',
              isDeleted: false,
            },
          ],
          platform: Platform.INSTAGRAM,
        },
      ] as unknown as IPost[],
    });

    expect(items[0]?.media).toEqual({
      ingredient: {
        category: IngredientCategory.IMAGE,
        id: 'live',
        isDeleted: false,
      },
      isVideo: false,
    });
  });
});

describe('release targets and their connected account', () => {
  const release = {
    baseContent: 'Sofa day',
    createdAt: '2026-11-26T09:00:00.000Z',
    id: 'release-1',
    media: [],
    status: 'published',
    targets: [
      { credentialId: 'credential-1', id: 'post-1', platform: 'instagram' },
      { credentialId: 'credential-2', id: 'post-2', platform: 'twitter' },
    ],
    title: 'Sofa day carousel',
  } as unknown as IReleaseGroup;
  const credentials = [
    {
      externalHandle: 'koro',
      externalName: 'Koro',
      id: 'credential-1',
      platform: 'instagram',
    },
  ] as unknown as ICredential[];

  it('gets the release avatar from its target post even without a selected brand', () => {
    const [item] = createPublishingContentLibraryItems({
      articles: [],
      newsletters: [],
      releases: [release],
      posts: [
        {
          id: 'post-1',
          credential: {
            ...credentials[0],
            externalAvatar: 'https://example.test/portrait.jpg',
          },
        } as IPost,
      ],
    });
    expect(item?.accounts?.[0]?.avatarUrl).toBe(
      'https://example.test/portrait.jpg',
    );
    expect(item?.accounts?.[0]?.platform).toBe('instagram');
  });

  it('resolves a standalone post by credential ID', () => {
    const [item] = createPublishingContentLibraryItems({
      articles: [],
      newsletters: [],
      credentials,
      posts: [{ id: 'post-1', credentialId: 'credential-1' } as IPost],
    });
    expect(item?.accounts?.[0]?.handle).toBe('koro');
  });

  it('gives each target the connected account the list does not carry', () => {
    const [item] = createPublishingContentLibraryItems({
      articles: [],
      credentials,
      newsletters: [],
      posts: [],
      releases: [release],
    });

    expect(item?.release?.targets?.map((target) => target.credential)).toEqual([
      credentials[0],
      undefined,
    ]);
    expect(item?.accounts?.map((account) => account.id)).toEqual([
      'credential-1',
    ]);
  });
});

describe('hasPublishingInFlight', () => {
  it.each([
    [
      'a publishing release',
      { releases: [{ status: 'publishing' }], posts: [] },
    ],
    ['a processing post', { releases: [], posts: [{ status: 'PROCESSING' }] }],
  ])('is true for %s', (_name, input) => {
    expect(
      hasPublishingInFlight(
        input as unknown as { posts: IPost[]; releases: IReleaseGroup[] },
      ),
    ).toBe(true);
  });

  it.each([
    ['nothing', { releases: [], posts: [] }],
    [
      'finished and waiting posts',
      {
        posts: [{ status: 'DRAFT' }],
        releases: [{ status: 'published' }, { status: 'scheduled' }],
      },
    ],
  ])('is false for %s', (_name, input) => {
    expect(
      hasPublishingInFlight(
        input as unknown as { posts: IPost[]; releases: IReleaseGroup[] },
      ),
    ).toBe(false);
  });

  it('extracts only in-flight post and release IDs for targeted polling', () => {
    const ids = getInFlightPublishingIds({
      posts: [
        { id: 'post-done', status: 'published' },
        { id: 'post-live', status: 'PROCESSING' },
      ] as unknown as IPost[],
      releases: [
        { id: 'rel-draft', status: 'draft' },
        { id: 'rel-pub', status: 'publishing' },
      ] as unknown as IReleaseGroup[],
    });

    expect(ids).toEqual({
      postIds: ['post-live'],
      releaseIds: ['rel-pub'],
    });
  });

  it('caps release pagination at MAX_COLLECTED_RELEASE_PAGES when hasNext never clears', async () => {
    const requestedPages: number[] = [];
    const controller = new AbortController();

    const collected = await collectPublishingReleasePages(async (page) => {
      requestedPages.push(page);
      return {
        hasNext: true,
        items: [{ id: `rel-${page}` } as IReleaseGroup],
      };
    }, controller.signal);

    expect(requestedPages).toHaveLength(MAX_COLLECTED_RELEASE_PAGES);
    expect(collected).toHaveLength(MAX_COLLECTED_RELEASE_PAGES);
  });
});

describe('sortPublishingContentLibraryItems', () => {
  const item = (
    id: string,
    createdAt: string,
    scheduledAt?: string | null,
  ): PublishingContentLibraryItem => ({
    channel: 'x',
    createdAt,
    id,
    scheduledAt,
    status: 'draft',
    summary: '',
    title: id,
    type: 'post',
  });
  const rows = [
    item('b', '2026-12-02T00:00:00Z', '2026-12-20T00:00:00Z'),
    item('a', '2026-12-01T00:00:00Z', '2026-12-10T00:00:00Z'),
    item('c', '2026-12-03T00:00:00Z', null),
  ];
  const ids = (sorted: PublishingContentLibraryItem[]) =>
    sorted.map((row) => row.id);

  it('orders by creation, newest or oldest first', () => {
    expect(ids(sortPublishingContentLibraryItems(rows, 'newest'))).toEqual([
      'c',
      'b',
      'a',
    ]);
    expect(ids(sortPublishingContentLibraryItems(rows, 'oldest'))).toEqual([
      'a',
      'b',
      'c',
    ]);
  });

  it('orders by schedule and sends a post with no date last either way', () => {
    expect(
      ids(sortPublishingContentLibraryItems(rows, 'scheduled-earliest')),
    ).toEqual(['a', 'b', 'c']);
    expect(
      ids(sortPublishingContentLibraryItems(rows, 'scheduled-latest')),
    ).toEqual(['b', 'a', 'c']);
  });

  it('leaves the input untouched and falls back to newest for an unknown value', () => {
    const before = ids(rows);
    sortPublishingContentLibraryItems(rows, 'oldest');
    expect(ids(rows)).toEqual(before);
    expect(parsePublishingContentSort('nonsense')).toBe('newest');
    expect(parsePublishingContentSort(null)).toBe('newest');
    expect(parsePublishingContentSort('oldest')).toBe('oldest');
  });
});
