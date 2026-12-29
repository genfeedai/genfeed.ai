import { runWithActionOrigin } from '@api/action-origin/action-origin.context';
import { YoutubeAppOnlyException } from '@api/action-origin/youtube-app-only.policy';
import {
  IN_APP_CALLERS,
  OUTSIDE_CALLERS,
} from '@api/action-origin/youtube-app-only.testing';
import type { IngredientsService } from '@api/collections/ingredients/services/ingredients.service';
import type { PostPlatformDeletionService } from '@api/collections/posts/services/post-platform-deletion.service';
import { PostRemovalService } from '@api/collections/posts/services/post-removal.service';
import type { PostsService } from '@api/collections/posts/services/posts.service';
import { createMockLogger } from '@libs/logger/logger.mock';
import {
  getBrandLimit,
  runWithBrandLimit,
} from '@libs/prisma/brand-limit.context';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { describe, expect, it, vi } from 'vitest';

interface PostRow {
  brandId: string;
  credentialId?: string | null;
  entityIngredientId?: string | null;
  externalId?: string | null;
  /** The release the post is a target of. */
  groupId?: string | null;
  id: string;
  isDeleted: boolean;
  media: string[];
  organizationId: string;
  parentId?: string | null;
  platform: string | null;
  publicationDate?: Date | null;
  publishedAt?: Date | null;
  status: string;
  targetExecutionState?: string | null;
  url: string | null;
}

/**
 * An in-memory library and post table that answers only the queries the
 * service sends, so a query it did not expect fails the spec.
 */
function build(options: {
  assets: Record<string, { editable: boolean }>;
  /** The network refuses every delete. */
  networkRefuses?: boolean;
  posts: PostRow[];
}) {
  const posts = options.posts.map((post) => ({ ...post }));
  /** Releases by id, live unless deleted, from the posts' `groupId`. */
  const releases = new Map<string, { isDeleted: boolean }>(
    options.posts.flatMap((row) =>
      row.groupId ? [[row.groupId, { isDeleted: false }] as const] : [],
    ),
  );
  const assets = new Map(
    Object.entries(options.assets).map(([id, asset]) => [
      id,
      { ...asset, isDeleted: false },
    ]),
  );
  const liveLinks = (post: PostRow) =>
    post.media
      .filter((id) => assets.get(id)?.isDeleted === false)
      .map((ingredientId) => ({ ingredientId }));
  const inScope = (where: Record<string, unknown>, post: PostRow) =>
    post.organizationId === where.organizationId &&
    post.isDeleted === where.isDeleted &&
    // The real client adds the caller's brand limit to every query.
    (getBrandLimit()?.includes(post.brandId) ?? true);

  const prisma = {
    postGroup: {
      updateMany: vi.fn(
        async ({
          data,
          where,
        }: {
          data: { isDeleted: boolean };
          where: { id: string; isDeleted: boolean; organizationId: string };
        }) => {
          const release = releases.get(where.id);
          if (
            !release ||
            release.isDeleted !== where.isDeleted ||
            where.organizationId !== 'org-1'
          ) {
            return { count: 0 };
          }
          release.isDeleted = data.isDeleted;
          return { count: 1 };
        },
      ),
    },
    ingredient: {
      findMany: vi.fn(async ({ where }: { where: { id: { in: string[] } } }) =>
        where.id.in
          .filter((id) => assets.get(id)?.isDeleted === false)
          .map((id) => ({ id })),
      ),
    },
    post: {
      findFirst: vi.fn(
        async ({ where }: { where: Record<string, unknown> }) => {
          const notIn = (where.id as { notIn?: string[] } | undefined)?.notIn;
          const or = where.OR as
            | {
                entityIngredientId?: string;
                ingredientLinks?: { some: { ingredientId: string } };
              }[]
            | undefined;
          const post = posts.find((row) => {
            if (!inScope(where, row)) return false;
            if (notIn) {
              // "Another live post uses this media": a link or an entity pointer.
              return (
                !notIn.includes(row.id) &&
                (or ?? []).some(
                  (clause) =>
                    (clause.entityIngredientId !== undefined &&
                      clause.entityIngredientId === row.entityIngredientId) ||
                    (clause.ingredientLinks !== undefined &&
                      row.media.includes(
                        clause.ingredientLinks.some.ingredientId,
                      )),
                )
              );
            }
            if (where.groupId !== undefined) {
              return row.groupId === where.groupId;
            }
            return (
              row.id === where.id &&
              (where.brandId === undefined || row.brandId === where.brandId)
            );
          });
          return post ? { ...post, ingredientLinks: liveLinks(post) } : null;
        },
      ),
      findMany: vi.fn(async ({ where }: { where: Record<string, unknown> }) => {
        const ids = (where.id as { notIn: string[] } | undefined)?.notIn;
        const entity = (
          where.entityIngredientId as { in: string[] } | undefined
        )?.in;
        return posts
          .filter(
            (row) =>
              inScope(where, row) &&
              (where.parentId === undefined ||
                row.parentId === where.parentId) &&
              !ids?.includes(row.id) &&
              (!entity || entity.includes(row.entityIngredientId ?? '')),
          )
          .map((row) => ({ ...row, ingredientLinks: liveLinks(row) }));
      }),
    },
  };
  const postsService = {
    remove: vi.fn(async (id: string) => {
      const post = posts.find((row) => row.id === id);
      if (!post) return null;
      for (const child of posts.filter((row) => row.parentId === id)) {
        child.isDeleted = true;
      }
      post.isDeleted = true;
      return post;
    }),
  };
  const ingredientsService = {
    softDeleteOneScoped: vi.fn(async ({ id }: { id: string }) => {
      const asset = assets.get(id);
      if (!asset || asset.isDeleted || !asset.editable) return null;
      asset.isDeleted = true;
      return { id };
    }),
  };
  /** Post ids still live on the network. */
  const network = new Set(
    options.posts.flatMap((row) => (row.externalId ? [row.externalId] : [])),
  );
  const platformDeletion = {
    deleteOnPlatform: async (
      _organizationId: string,
      row: { externalId: string | null },
    ) => {
      if (!row.externalId) return 'not-published' as const;
      if (options.networkRefuses) throw new Error('network refused');
      network.delete(row.externalId);
      return 'deleted' as const;
    },
  };
  const logger = createMockLogger();
  const service = new PostRemovalService(
    asPrismaService(prisma),
    postsService as unknown as PostsService,
    ingredientsService as unknown as IngredientsService,
    platformDeletion as unknown as PostPlatformDeletionService,
    logger,
  );
  return { assets, network, posts, releases, service };
}

const params = {
  editor: { brandId: 'brand-1', userIds: ['user-1'] },
  organizationId: 'org-1',
};

function post(overrides: Partial<PostRow> & { id: string }): PostRow {
  return {
    brandId: 'brand-1',
    isDeleted: false,
    media: [],
    organizationId: 'org-1',
    platform: 'instagram',
    status: 'public',
    url: 'https://www.instagram.com/p/abc/',
    ...overrides,
  };
}

describe('PostRemovalService', () => {
  it('deletes a published post and the media only it uses, and says the platform copy stays', async () => {
    const { assets, posts, service } = build({
      assets: {
        a1: { editable: true },
        a2: { editable: true },
        shared: { editable: true },
      },
      posts: [
        post({
          id: 'p1',
          media: ['a1', 'a2', 'shared'],
          status: 'draft',
          targetExecutionState: 'published',
          publishedAt: new Date(),
        }),
        post({ id: 'p2', media: ['shared'], status: 'draft' }),
      ],
    });

    const result = await service.removePost({
      ...params,
      includeMedia: true,
      postId: 'p1',
    });

    expect(result).toEqual({
      deletedOnPlatform: false,
      draftUrl: null,
      media: {
        deleted: ['a1', 'a2'],
        kept: [{ id: 'shared', reason: 'used-by-another-post' }],
      },
      platform: 'instagram',
      platformDeletion: 'not-requested',
      postId: 'p1',
      previousStatus: 'public',
      publishedUrl: 'https://www.instagram.com/p/abc/',
      verified: { mediaGone: true, postGone: true },
    });
    expect(posts.map((row) => [row.id, row.isDeleted])).toEqual([
      ['p1', true],
      ['p2', false],
    ]);
    expect(assets.get('shared')?.isDeleted).toBe(false);
  });

  it('reports a post the provider only holds as a draft as a draft, with its link kept as a draft link', async () => {
    const { service } = build({
      assets: {},
      posts: [
        post({
          externalId: '4242',
          id: 'p1',
          platform: 'devto',
          publicationDate: null,
          publishedAt: null,
          targetExecutionState: 'published',
          url: 'https://dev.to/a/a-title-temp-slug-1',
        }),
      ],
    });

    const result = await service.removePost({
      ...params,
      includeMedia: false,
      postId: 'p1',
    });

    expect(result).toMatchObject({
      draftUrl: 'https://dev.to/a/a-title-temp-slug-1',
      previousStatus: 'draft',
      publishedUrl: null,
    });
  });

  it('deletes a release with its last post, so no read returns it empty', async () => {
    const { posts, releases, service } = build({
      assets: {},
      posts: [
        post({ groupId: 'release-1', id: 'p1', status: 'failed' }),
        post({ groupId: 'release-2', id: 'p2', status: 'failed' }),
        post({ groupId: 'release-2', id: 'p3', status: 'failed' }),
      ],
    });

    await service.removePost({ ...params, includeMedia: false, postId: 'p1' });
    await service.removePost({ ...params, includeMedia: false, postId: 'p2' });

    expect(posts.map((row) => [row.id, row.isDeleted])).toEqual([
      ['p1', true],
      ['p2', true],
      ['p3', false],
    ]);
    expect(releases.get('release-1')?.isDeleted).toBe(true);
    expect(releases.get('release-2')?.isDeleted).toBe(false);
  });

  it('counts the posts of brands the caller is not limited to as use', async () => {
    const { assets, posts, releases, service } = build({
      assets: { own: { editable: true }, shared: { editable: true } },
      posts: [
        post({ groupId: 'release-1', id: 'p1', media: ['own', 'shared'] }),
        post({
          brandId: 'brand-2',
          groupId: 'release-1',
          id: 'p2',
          media: ['shared'],
        }),
      ],
    });

    const remove = (postId: string) =>
      runWithBrandLimit(['brand-1'], () =>
        service.removePost({ ...params, includeMedia: true, postId }),
      );
    const result = await remove('p1');

    expect(result?.media).toEqual({
      deleted: ['own'],
      kept: [{ id: 'shared', reason: 'used-by-another-post' }],
    });
    expect(assets.get('shared')?.isDeleted).toBe(false);
    expect(releases.get('release-1')?.isDeleted).toBe(false);
    expect(await remove('p2')).toBeNull();
    expect(posts.map((row) => row.isDeleted)).toEqual([true, false]);
  });

  it('keeps every asset unless the caller asks for the media', async () => {
    const { assets, service } = build({
      assets: { a1: { editable: true } },
      posts: [post({ id: 'p1', media: ['a1'] })],
    });

    const result = await service.removePost({
      ...params,
      includeMedia: false,
      postId: 'p1',
    });

    expect(result?.media).toEqual({ deleted: [], kept: [] });
    expect(result?.verified.postGone).toBe(true);
    expect(assets.get('a1')?.isDeleted).toBe(false);
  });

  it('keeps media the caller may not edit and reports why', async () => {
    const { assets, service } = build({
      assets: { mine: { editable: true }, theirs: { editable: false } },
      posts: [post({ id: 'p1', media: ['mine', 'theirs'] })],
    });

    const result = await service.removePost({
      ...params,
      includeMedia: true,
      postId: 'p1',
    });

    expect(result?.media).toEqual({
      deleted: ['mine'],
      kept: [{ id: 'theirs', reason: 'not-editable' }],
    });
    expect(assets.get('theirs')?.isDeleted).toBe(false);
  });

  it('counts the media of thread replies as the post own, and an entity ingredient as use', async () => {
    const { assets, service } = build({
      assets: {
        reply: { editable: true },
        video: { editable: true },
      },
      posts: [
        post({ entityIngredientId: 'video', id: 'p1' }),
        post({ id: 'r1', media: ['reply'], parentId: 'p1' }),
      ],
    });

    const result = await service.removePost({
      ...params,
      includeMedia: true,
      postId: 'p1',
    });

    expect(result?.media.deleted.sort()).toEqual(['reply', 'video']);
    expect(assets.get('reply')?.isDeleted).toBe(true);
  });

  it('does not find a post of another organization or brand', async () => {
    const { posts, service } = build({
      assets: {},
      posts: [post({ id: 'p1', organizationId: 'org-2' }), post({ id: 'p3' })],
    });

    await expect(
      service.removePost({ ...params, includeMedia: false, postId: 'p1' }),
    ).resolves.toBeNull();
    await expect(
      service.removePost({
        ...params,
        brandId: 'brand-9',
        includeMedia: false,
        postId: 'p3',
      }),
    ).resolves.toBeNull();
    expect(posts.every((row) => !row.isDeleted)).toBe(true);
  });

  it('is not found a second time', async () => {
    const { service } = build({ assets: {}, posts: [post({ id: 'p1' })] });

    await service.removePost({ ...params, includeMedia: false, postId: 'p1' });

    await expect(
      service.removePost({ ...params, includeMedia: false, postId: 'p1' }),
    ).resolves.toBeNull();
  });

  it('deletes the post on its network first when asked, then in Genfeed', async () => {
    const { network, posts, service } = build({
      assets: {},
      posts: [
        post({
          externalId: 'tweet-1',
          id: 'p1',
          platform: 'twitter',
        }),
      ],
    });

    const result = await service.removePost({
      ...params,
      deleteOnPlatform: true,
      includeMedia: false,
      postId: 'p1',
    });

    expect(result?.deletedOnPlatform).toBe(true);
    expect(result?.platformDeletion).toBe('deleted');
    expect([...network]).toEqual([]);
    expect(posts[0].isDeleted).toBe(true);
  });

  it('leaves the network copy alone unless asked', async () => {
    const { network, service } = build({
      assets: {},
      posts: [post({ externalId: 'tweet-1', id: 'p1', platform: 'twitter' })],
    });

    const result = await service.removePost({
      ...params,
      includeMedia: false,
      postId: 'p1',
    });

    expect(result?.deletedOnPlatform).toBe(false);
    expect(result?.platformDeletion).toBe('not-requested');
    expect([...network]).toEqual(['tweet-1']);
  });

  it('deletes nothing in Genfeed or its media when the network refuses', async () => {
    const { assets, network, posts, service } = build({
      assets: { a1: { editable: true } },
      networkRefuses: true,
      posts: [
        post({
          externalId: 'tweet-1',
          id: 'p1',
          media: ['a1'],
          platform: 'twitter',
        }),
      ],
    });

    await expect(
      service.removePost({
        ...params,
        deleteOnPlatform: true,
        includeMedia: true,
        postId: 'p1',
      }),
    ).rejects.toThrow('network refused');

    expect(posts[0].isDeleted).toBe(false);
    expect(assets.get('a1')?.isDeleted).toBe(false);
    expect([...network]).toEqual(['tweet-1']);
  });

  it('reports a post that never reached a network as not published', async () => {
    const { service } = build({
      assets: {},
      posts: [post({ id: 'p1', platform: 'twitter', status: 'draft' })],
    });

    const result = await service.removePost({
      ...params,
      deleteOnPlatform: true,
      includeMedia: false,
      postId: 'p1',
    });

    expect(result?.deletedOnPlatform).toBe(false);
    expect(result?.platformDeletion).toBe('not-published');
  });

  describe('YouTube stays in the Genfeed app', () => {
    const remove = () =>
      build({
        assets: {},
        posts: [
          post({ id: 'yt', platform: 'youtube', externalId: 'video-1' }),
          post({ id: 'ig' }),
        ],
      });

    it.each(OUTSIDE_CALLERS)(
      'refuses to delete a YouTube post for %s and deletes nothing',
      async (_name, origin) => {
        const { network, posts, service } = remove();

        await expect(
          runWithActionOrigin(origin, () =>
            service.removePost({
              ...params,
              deleteOnPlatform: true,
              includeMedia: false,
              postId: 'yt',
            }),
          ),
        ).rejects.toBeInstanceOf(YoutubeAppOnlyException);

        expect(posts.every((row) => !row.isDeleted)).toBe(true);
        expect(network.has('video-1')).toBe(true);
      },
    );

    it.each(OUTSIDE_CALLERS)(
      'still deletes a post on another platform for %s',
      async (_name, origin) => {
        const { posts, service } = remove();

        await runWithActionOrigin(origin, () =>
          service.removePost({
            ...params,
            includeMedia: false,
            postId: 'ig',
          }),
        );

        expect(posts.find((row) => row.id === 'ig')?.isDeleted).toBe(true);
      },
    );

    it.each(IN_APP_CALLERS)(
      'still deletes a YouTube post for %s',
      async (_name, origin) => {
        const { posts, service } = remove();

        await runWithActionOrigin(origin, () =>
          service.removePost({
            ...params,
            includeMedia: false,
            postId: 'yt',
          }),
        );

        expect(posts.find((row) => row.id === 'yt')?.isDeleted).toBe(true);
      },
    );
  });
});
