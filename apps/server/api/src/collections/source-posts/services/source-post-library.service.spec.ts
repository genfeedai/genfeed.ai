vi.mock('@genfeedai/prisma', async () => {
  const { canonicalPrismaMock } = await import(
    '@api/shared/testing/prisma-mock'
  );
  return canonicalPrismaMock();
});
vi.mock(
  '@api/collections/posts/services/post-publication-capture.write',
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import('@api/collections/posts/services/post-publication-capture.write')
    >()),
    recordExternalPublicationWrite: vi.fn(),
  }),
);

import { runWithActionOrigin } from '@api/action-origin/action-origin.context';
import { OUTSIDE_CALLERS } from '@api/action-origin/youtube-app-only.testing';
import { recordExternalPublicationWrite } from '@api/collections/posts/services/post-publication-capture.write';
import { SourcePostLibraryService } from '@api/collections/source-posts/services/source-post-library.service';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import { AgentSourceImportPendingError } from '@api/services/agent-source-ingest/agent-source-download.service';
import type { AgentSourceIngestService } from '@api/services/agent-source-ingest/agent-source-ingest.service';
import type { CacheService } from '@api/services/cache/cache.service';
import { buildReadCacheTags } from '@api/shared/services/base/base-cache-tags.util';
import { SocialSourceType } from '@genfeedai/contracts';
import { IngredientCategory, PostCategory } from '@genfeedai/prisma';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import {
  BadRequestException,
  ServiceUnavailableException,
} from '@nestjs/common';

type Row = Record<string, unknown>;

type PostRow = Row & {
  id: string;
  url: string;
  category: PostCategory;
  ingredientIds: string[];
};

type CaptureResult = Awaited<ReturnType<typeof recordExternalPublicationWrite>>;

/**
 * Matches a row against the subset of Prisma `where` syntax the service uses:
 * equality, `{ in: [...] }`, nested relation filters and
 * `ingredientLinks: { every: { ingredientId: { in: [...] } } }`.
 */
function matches(row: Row, where: Row): boolean {
  return Object.entries(where).every(([key, expected]) => {
    if (expected === undefined) return true;
    if (key === 'OR')
      return (expected as Row[]).some((option) => matches(row, option));
    const actual = row[key];
    if (key === 'ingredientLinks') {
      const allowed = (
        expected as { every: { ingredientId: { in: string[] } } }
      ).every.ingredientId.in;
      return (row.ingredientIds as string[]).every((id) =>
        allowed.includes(id),
      );
    }
    if (expected && typeof expected === 'object') {
      if ('in' in expected) return (expected.in as unknown[]).includes(actual);
      return (
        actual !== null &&
        typeof actual === 'object' &&
        matches(actual as Row, expected as Row)
      );
    }
    return actual === expected;
  });
}

const context = { organizationId: 'org-1', brandId: 'brand-1', userId: 'u-1' };

/** A tag-invalidated cache, as the Posts list uses it. */
class FakeCache {
  private readonly entries = new Map<
    string,
    { value: unknown; tags: string[] }
  >();

  get<T>(key: string): T | undefined {
    return this.entries.get(key)?.value as T | undefined;
  }

  set(key: string, value: unknown, tags: string[]): void {
    this.entries.set(key, { value, tags });
  }

  async invalidateByTags(tags: string[]): Promise<number> {
    let removed = 0;
    for (const [key, entry] of this.entries)
      if (entry.tags.some((tag) => tags.includes(tag))) {
        this.entries.delete(key);
        removed++;
      }
    return removed;
  }
}

function mediaSet(itemCount: number, isComplete = true) {
  return { mediaSet: { isComplete, itemCount } };
}

function ownReel(overrides: Row = {}): Row {
  return {
    id: 'sp-1',
    organizationId: 'org-1',
    brandId: 'brand-1',
    isDeleted: false,
    platform: 'instagram',
    externalId: '1789',
    sourceUrl: 'https://www.instagram.com/reel/abc/',
    mediaUrls: [' https://cdn.example.com/reel.mp4 '],
    raw: mediaSet(1),
    text: 'Behind the scenes of our launch',
    publishedAt: new Date('2026-12-01T10:00:00.000Z'),
    collectedAt: new Date('2026-12-02T10:00:00.000Z'),
    authorId: 'ig-42',
    authorHandle: 'brand',
    source: { sourceType: SocialSourceType.OWN_ACCOUNT, isDeleted: false },
    ...overrides,
  };
}

describe('SourcePostLibraryService', () => {
  let sourcePosts: Row[];
  let posts: PostRow[];
  let ingredients: Row[];
  let fetchedUrls: string[];
  let ingest: (input: {
    url: string;
    ingredientId: string;
  }) => Promise<{ ingredientId: string }>;

  const prisma = {
    socialMessage: { findFirst: async () => null },
    sourcePost: {
      findFirst: async ({ where }: { where: Row }) =>
        sourcePosts.find((row) => matches(row, where)) ?? null,
    },
    post: {
      findFirst: async ({ where }: { where: Row }) => {
        const post = posts.find((row) => matches(row, where));
        return post
          ? {
              ...post,
              ingredientLinks: post.ingredientIds.map((ingredientId) => ({
                ingredientId,
              })),
            }
          : null;
      },
      update: async ({
        where,
        data,
      }: {
        where: Row;
        data: {
          category: PostCategory;
          ingredientLinks: {
            createMany: { data: { ingredientId: string }[] };
          };
        };
      }) => {
        const post = posts.find((row) => matches(row, where));
        if (!post) throw new Error('post not found');
        post.category = data.category;
        post.ingredientIds = data.ingredientLinks.createMany.data.map(
          (link) => link.ingredientId,
        );
        return post;
      },
    },
    ingredient: {
      findMany: async ({ where }: { where: Row }) =>
        ingredients.filter((row) => matches(row, where)),
    },
  };
  const sourceIngest = {
    importUrl: (input: { url: string; ingredientId: string }) => ingest(input),
  };
  let cache: FakeCache;
  const service = new SourcePostLibraryService(
    asPrismaService(prisma),
    sourceIngest as unknown as AgentSourceIngestService,
    {
      invalidateByTags: (tags: string[]) => cache.invalidateByTags(tags),
    } as unknown as CacheService,
  );

  /** The organization's post list, cached under its read tags. */
  function listPosts(organizationId: string) {
    const key = `posts:${organizationId}`;
    const cached = cache.get<{ id: string; ingredientIds: string[] }[]>(key);
    if (cached) return cached;
    const page = posts
      .filter((row) => row.organizationId === organizationId)
      .map((row) => ({ id: row.id, ingredientIds: [...row.ingredientIds] }));
    cache.set(key, page, buildReadCacheTags('post', organizationId));
    return page;
  }

  function ownCarousel(urls: string[], set: Row = mediaSet(urls.length)): Row {
    return ownReel({
      sourceUrl: 'https://www.instagram.com/p/carousel/',
      mediaUrls: urls,
      raw: set,
    });
  }

  /** Stores media as Library ingredients, reusing an id already stored. */
  function storeMedia(input: { url: string; ingredientId: string }) {
    fetchedUrls.push(input.url);
    if (!ingredients.some((row) => row.id === input.ingredientId))
      ingredients.push({
        id: input.ingredientId,
        organizationId: 'org-1',
        brandId: 'brand-1',
        isDeleted: false,
        category: input.url.endsWith('.mp4')
          ? IngredientCategory.VIDEO
          : IngredientCategory.IMAGE,
      });
    return Promise.resolve({ ingredientId: input.ingredientId });
  }

  beforeEach(() => {
    sourcePosts = [ownReel()];
    posts = [];
    ingredients = [];
    fetchedUrls = [];
    cache = new FakeCache();
    ingest = storeMedia;
    // Records the post by its permalink, as the real write does.
    vi.mocked(recordExternalPublicationWrite).mockImplementation(
      async (_prisma, input, scope) => {
        const { url } = input;
        if (!url) throw new Error('A captured post needs its permalink');
        const existing = posts.find((row) => row.url === url);
        if (existing)
          return { postId: existing.id, created: false } as CaptureResult;
        const post: PostRow = {
          id: `post-${posts.length + 1}`,
          organizationId: scope.organizationId,
          brandId: input.brandId,
          platform: input.platform,
          targetExecutionState: 'published',
          isDeleted: false,
          url,
          externalId: input.externalId,
          description: input.description,
          publicationDate: input.publicationDate,
          author: input.author,
          category: PostCategory.TEXT,
          ingredientIds: [],
        };
        posts.push(post);
        return { postId: post.id, created: true } as CaptureResult;
      },
    );
  });

  it('reuses edited native saves without restoring media and respects deletion', async () => {
    const saved = await service.saveAsPost('sp-1', context);
    posts[0].ingredientIds = [];
    fetchedUrls = [];
    expect(await service.resolveBreakoutPost('sp-1', context)).toBe(
      saved.postId,
    );
    expect(posts[0].ingredientIds).toEqual([]);
    posts[0].isDeleted = true;
    expect(await service.resolveBreakoutPost('sp-1', context)).toBeNull();
    expect(fetchedUrls).toEqual([]);
  });

  it.each([
    {},
    { inReplyToId: 'other' },
    { authorId: 'me', inReplyToId: 'me' },
  ])('never auto-saves ambiguous or non-standalone X items %j', async (raw) => {
    sourcePosts = [ownReel({ platform: 'twitter', raw })];
    expect(await service.resolveBreakoutPost('sp-1', context)).toBeNull();
    expect(posts).toEqual([]);
  });

  it('copies own-account media into the Library and records a provider-read post', async () => {
    const result = await service.saveAsPost('sp-1', context);
    const libraryIds = ingredients.map((row) => row.id);

    expect(fetchedUrls).toEqual(['https://cdn.example.com/reel.mp4']);
    expect(posts).toEqual([
      expect.objectContaining({
        id: 'post-1',
        organizationId: 'org-1',
        brandId: 'brand-1',
        url: 'https://www.instagram.com/reel/abc/',
        externalId: '1789',
        description: 'Behind the scenes of our launch',
        publicationDate: '2026-12-01T10:00:00.000Z',
        author: { externalId: 'ig-42', handle: 'brand' },
        category: PostCategory.VIDEO,
        ingredientIds: libraryIds,
      }),
    ]);
    expect(result).toEqual({
      postId: 'post-1',
      ingredientIds: libraryIds,
      isCreated: true,
    });
  });

  it('reuses the same post and Library media when saved again', async () => {
    const first = await service.saveAsPost('sp-1', context);
    const second = await service.saveAsPost('sp-1', context);

    expect(second).toEqual({ ...first, isCreated: false });
    expect(posts).toHaveLength(1);
    expect(ingredients).toHaveLength(1);
  });

  it('saves every carousel item in order, videos included', async () => {
    sourcePosts = [
      ownCarousel([
        'https://cdn.example.com/1.jpg',
        'https://cdn.example.com/2.mp4',
        'https://cdn.example.com/3.jpg',
      ]),
    ];

    const result = await service.saveAsPost('sp-1', context);

    expect(fetchedUrls).toEqual([
      'https://cdn.example.com/1.jpg',
      'https://cdn.example.com/2.mp4',
      'https://cdn.example.com/3.jpg',
    ]);
    expect(posts[0]).toEqual(
      expect.objectContaining({
        category: PostCategory.VIDEO,
        ingredientIds: result.ingredientIds,
      }),
    );
    expect(result.ingredientIds).toHaveLength(3);
  });

  it.each([
    [
      'an item without a file',
      ['https://cdn.example.com/1.jpg'],
      mediaSet(2, false),
    ],
    ['fewer files than items', ['https://cdn.example.com/1.jpg'], mediaSet(3)],
  ])(
    'refuses a carousel with %s and points to uploading, since syncing again returns the same set',
    async (_case, urls, raw) => {
      sourcePosts = [ownCarousel(urls, raw)];

      const saving = service.saveAsPost('sp-1', context);
      await expect(saving).rejects.toThrow(/Upload the post's media/);
      await expect(saving).rejects.not.toThrow(/sync/i);
      expect(fetchedUrls).toEqual([]);
      expect(posts).toEqual([]);
    },
  );

  it('refuses a post of unknown completeness and points to the Instagram connection, which reads every item', async () => {
    // A public-profile read (or a sync from before completeness was stored)
    // carries no media set.
    sourcePosts = [ownCarousel(['https://cdn.example.com/1.jpg'], {})];

    const saving = service.saveAsPost('sp-1', context);
    await expect(saving).rejects.toThrow(/Instagram connection/);
    await expect(saving).rejects.not.toThrow(/synced before/);
    expect(fetchedUrls).toEqual([]);
    expect(posts).toEqual([]);
  });

  it('completes a post saved earlier from a partial sync', async () => {
    sourcePosts = [ownCarousel(['https://cdn.example.com/1.jpg'])];
    const first = await service.saveAsPost('sp-1', context);
    sourcePosts = [
      ownCarousel([
        'https://cdn.example.com/1.jpg',
        'https://cdn.example.com/2.jpg',
      ]),
    ];

    const second = await service.saveAsPost('sp-1', context);
    const third = await service.saveAsPost('sp-1', context);

    expect(second.ingredientIds[0]).toBe(first.ingredientIds[0]);
    expect(posts).toEqual([
      expect.objectContaining({ ingredientIds: second.ingredientIds }),
    ]);
    expect(third).toEqual(second);
    expect(ingredients).toHaveLength(2);
  });

  it('saves a text-only post without media', async () => {
    sourcePosts = [
      ownReel({
        platform: 'linkedin',
        sourceUrl: 'https://www.linkedin.com/feed/update/urn:li:share:1/',
        mediaUrls: [],
        raw: {},
      }),
    ];

    const result = await service.saveAsPost('sp-1', context);

    expect(result).toEqual({
      postId: 'post-1',
      ingredientIds: [],
      isCreated: true,
    });
    expect(posts[0]).toEqual(
      expect.objectContaining({
        category: PostCategory.TEXT,
        ingredientIds: [],
      }),
    );
  });

  it('shows a newly saved post in an already cached post list', async () => {
    expect(listPosts('org-1')).toEqual([]);

    const result = await service.saveAsPost('sp-1', context);

    expect(listPosts('org-1')).toEqual([
      { id: result.postId, ingredientIds: result.ingredientIds },
    ]);
  });

  it('shows media added to an existing post in an already cached post list', async () => {
    posts.push({
      id: 'post-captured',
      organizationId: 'org-1',
      brandId: 'brand-1',
      isDeleted: false,
      url: 'https://www.instagram.com/reel/abc/',
      category: PostCategory.TEXT,
      ingredientIds: [],
    });
    expect(listPosts('org-1')).toEqual([
      { id: 'post-captured', ingredientIds: [] },
    ]);

    const result = await service.saveAsPost('sp-1', context);

    expect(result.isCreated).toBe(false);
    expect(listPosts('org-1')).toEqual([
      { id: 'post-captured', ingredientIds: result.ingredientIds },
    ]);
  });

  it('keeps the media a post already has', async () => {
    posts.push({
      id: 'post-own',
      organizationId: 'org-1',
      brandId: 'brand-1',
      isDeleted: false,
      url: 'https://www.instagram.com/reel/abc/',
      category: PostCategory.IMAGE,
      ingredientIds: ['ingredient-original'],
    });

    const result = await service.saveAsPost('sp-1', context);

    expect(result.postId).toBe('post-own');
    expect(posts[0]).toEqual(
      expect.objectContaining({
        category: PostCategory.IMAGE,
        ingredientIds: ['ingredient-original'],
      }),
    );
  });

  it('refuses posts from accounts the brand does not own', async () => {
    sourcePosts = [
      ownReel({
        source: { sourceType: SocialSourceType.ACCOUNT, isDeleted: false },
      }),
    ];

    await expect(service.saveAsPost('sp-1', context)).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(fetchedUrls).toEqual([]);
    expect(posts).toEqual([]);
  });

  it("does not read another organization's source post", async () => {
    sourcePosts = [ownReel({ organizationId: 'org-2' })];

    await expect(service.saveAsPost('sp-1', context)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(fetchedUrls).toEqual([]);
    expect(posts).toEqual([]);
  });

  function ownTweet(raw: Row, text = 'Shipped the new editor'): Row {
    return ownReel({
      platform: 'twitter',
      sourceUrl: 'https://x.com/brand/status/1789',
      mediaUrls: [],
      raw,
      text,
      authorId: 'x-42',
    });
  }

  it.each([
    [
      'a reply to another account',
      ownTweet({ authorId: 'x-42', inReplyToId: 'x-7' }),
      /replies are comments, not posts.*start a new post/,
    ],
    [
      'a reply collected before reply state was kept',
      ownTweet({}, '@friend thanks for this'),
      /replies are comments, not posts/,
    ],
    [
      'a segment of the account’s own thread',
      ownTweet({ authorId: 'x-42', inReplyToId: 'x-42' }),
      /part of a thread.*Save the thread's first post/,
    ],
  ])(
    'refuses %s with a way forward, saving nothing',
    async (_label, row, reason) => {
      sourcePosts = [row];

      await expect(service.saveAsPost('sp-1', context)).rejects.toThrow(reason);
      expect(fetchedUrls).toEqual([]);
      expect(posts).toEqual([]);
    },
  );

  it('saves a standalone X post', async () => {
    sourcePosts = [ownTweet({ authorId: 'x-42', inReplyToId: null })];

    await expect(service.saveAsPost('sp-1', context)).resolves.toMatchObject({
      isCreated: true,
    });
  });

  it('refuses TikTok posts, whose video file is not shared', async () => {
    sourcePosts = [ownReel({ platform: 'tiktok' })];

    await expect(service.saveAsPost('sp-1', context)).rejects.toThrow(
      /TikTok doesn't share the video file/,
    );
    expect(fetchedUrls).toEqual([]);
  });

  it('reports a missing source post as not found', async () => {
    sourcePosts = [];

    await expect(service.saveAsPost('sp-1', context)).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('completes the initial automatic save after video copying finishes', async () => {
    ingest = () => Promise.reject(new AgentSourceImportPendingError('pending'));
    await expect(
      service.resolveBreakoutPost('sp-1', context),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(posts).toEqual([]);
    ingest = storeMedia;
    expect(await service.resolveBreakoutPost('sp-1', context)).toBe('post-1');
    expect(posts[0].ingredientIds).toHaveLength(1);
  });

  it('asks to retry while a video is still being copied', async () => {
    ingest = () => Promise.reject(new AgentSourceImportPendingError('pending'));

    await expect(service.saveAsPost('sp-1', context)).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
    expect(posts).toEqual([]);
  });

  it('explains expired media links', async () => {
    ingest = () => Promise.reject(new BadRequestException('bad type'));

    await expect(service.saveAsPost('sp-1', context)).rejects.toThrow(
      /links may have expired/,
    );
    expect(posts).toEqual([]);
  });

  it.each(OUTSIDE_CALLERS)(
    'refuses %s to save a YouTube post',
    async (_name, caller) => {
      sourcePosts = [ownReel({ platform: 'youtube' })];
      await expect(
        runWithActionOrigin(caller, () => service.saveAsPost('sp-1', context)),
      ).rejects.toMatchObject({ response: { code: 'youtube_app_only' } });
      expect(posts).toEqual([]);
      expect(fetchedUrls).toEqual([]);
    },
  );
});
