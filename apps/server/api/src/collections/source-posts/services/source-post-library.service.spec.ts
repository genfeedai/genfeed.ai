vi.mock('@genfeedai/prisma', async () => {
  const { canonicalPrismaMock } = await import(
    '@api/shared/testing/prisma-mock'
  );
  return canonicalPrismaMock();
});
vi.mock(
  '@api/collections/posts/services/post-publication-capture.write',
  () => ({
    recordExternalPublicationWrite: vi.fn(),
  }),
);

import { recordExternalPublicationWrite } from '@api/collections/posts/services/post-publication-capture.write';
import { SourcePostLibraryService } from '@api/collections/source-posts/services/source-post-library.service';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import { AgentSourceImportPendingError } from '@api/services/agent-source-ingest/agent-source-download.service';
import type { AgentSourceIngestService } from '@api/services/agent-source-ingest/agent-source-ingest.service';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { SocialSourceType } from '@genfeedai/contracts';
import { IngredientCategory, PostCategory } from '@genfeedai/prisma';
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
 * `ingredientLinks: { none: {} }`.
 */
function matches(row: Row, where: Row): boolean {
  return Object.entries(where).every(([key, expected]) => {
    const actual = row[key];
    if (key === 'ingredientLinks')
      return (row.ingredientIds as string[]).length === 0;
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

function ownReel(overrides: Row = {}): Row {
  return {
    id: 'sp-1',
    organizationId: 'org-1',
    brandId: 'brand-1',
    isDeleted: false,
    platform: 'instagram',
    externalId: '1789',
    sourceUrl: 'https://www.instagram.com/reel/abc/',
    mediaUrls: [
      'https://cdn.example.com/reel.mp4',
      ' https://cdn.example.com/cover.jpg ',
    ],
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
    sourcePost: {
      findFirst: async ({ where }: { where: Row }) =>
        sourcePosts.find((row) => matches(row, where)) ?? null,
    },
    post: {
      findFirst: async ({ where }: { where: Row }) =>
        posts.find((row) => matches(row, where)) ?? null,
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
  const service = new SourcePostLibraryService(
    prisma as unknown as PrismaService,
    sourceIngest as unknown as AgentSourceIngestService,
  );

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
    ingest = storeMedia;
    // Records the post by its permalink, as the real write does.
    vi.mocked(recordExternalPublicationWrite).mockImplementation(
      async (_prisma, input, scope) => {
        const existing = posts.find((row) => row.url === input.url);
        if (existing)
          return { postId: existing.id, created: false } as CaptureResult;
        const post: PostRow = {
          id: `post-${posts.length + 1}`,
          organizationId: scope.organizationId,
          brandId: input.brandId,
          isDeleted: false,
          url: input.url,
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

  it('copies own-account media into the Library and records a provider-read post', async () => {
    const result = await service.saveAsPost('sp-1', context);
    const libraryIds = ingredients.map((row) => row.id);

    expect(fetchedUrls).toEqual([
      'https://cdn.example.com/reel.mp4',
      'https://cdn.example.com/cover.jpg',
    ]);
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
    expect(ingredients).toHaveLength(2);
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
});
