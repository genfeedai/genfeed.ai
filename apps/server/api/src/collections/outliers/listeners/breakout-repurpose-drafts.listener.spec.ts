import type { BreakoutWinnerDetectedEvent } from '@api/collections/outliers/breakout-winner-detected.event';
import { BreakoutRepurposeDraftsListener } from '@api/collections/outliers/listeners/breakout-repurpose-drafts.listener';
import type {
  PostRepurposeService,
  RepurposePostParams,
} from '@api/collections/posts/services/post-repurpose.service';
import {
  type SourcePostLibraryService,
  SourcePostMediaPendingError,
} from '@api/collections/source-posts/services/source-post-library.service';
import type { CacheService } from '@api/services/cache/cache.service';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { Platform, PostRepurposeMode } from '@genfeedai/contracts';
import type { LoggerService } from '@libs/logger/logger.service';
import { BadRequestException } from '@nestjs/common';

interface PostRow {
  parentId?: string;
  targetSettings?: unknown;
  brandId: string;
  groupId: string | null;
  id: string;
  isDeleted: boolean;
  organizationId: string;
  originalPostId: string | null;
  platform: string;
}

interface CredentialRow {
  brandId: string;
  createdAt: Date;
  id: string;
  isConnected: boolean;
  isDeleted: boolean;
  organizationId: string;
  platform: string;
}

type Where = Record<string, unknown>;

const winner = (
  overrides: Partial<BreakoutWinnerDetectedEvent> = {},
): BreakoutWinnerDetectedEvent => ({
  brandId: 'brand-a',
  organizationId: 'org-a',
  platform: Platform.INSTAGRAM,
  postId: 'post-a',
  responseId: 'response-a',
  sourcePostId: null,
  userId: 'user-a',
  ...overrides,
});

const post = (overrides: Partial<PostRow> = {}): PostRow => ({
  brandId: 'brand-a',
  groupId: null,
  id: 'post-a',
  isDeleted: false,
  organizationId: 'org-a',
  originalPostId: null,
  platform: Platform.INSTAGRAM,
  ...overrides,
});

const credential = (
  id: string,
  platform: string,
  overrides: Partial<CredentialRow> = {},
): CredentialRow => ({
  brandId: 'brand-a',
  createdAt: new Date('2026-01-01T00:00:00.000Z'),
  id,
  isConnected: true,
  isDeleted: false,
  organizationId: 'org-a',
  platform,
  ...overrides,
});

/** The brand's channels: two LinkedIn accounts, X, the source Instagram, and noise. */
const channels = (): CredentialRow[] => [
  credential('linkedin-new', 'LINKEDIN', {
    createdAt: new Date('2026-03-01T00:00:00.000Z'),
  }),
  credential('linkedin-old', 'LINKEDIN'),
  credential('x-a', 'TWITTER'),
  credential('instagram-a', 'INSTAGRAM'),
  credential('facebook-off', 'FACEBOOK', { isConnected: false }),
  credential('threads-gone', 'THREADS', { isDeleted: true }),
  credential('youtube-other-brand', 'YOUTUBE', { brandId: 'brand-b' }),
  credential('mastodon-other-org', 'MASTODON', { organizationId: 'org-b' }),
];

/** Exact match on scalars, `{ in }` on lists, `OR` on alternatives; `undefined` is no filter. */
function matches(row: object, where: Where): boolean {
  return Object.entries(where).every(([key, value]) => {
    if (value === undefined) return true;
    if (key === 'OR')
      return (value as Where[]).some((option) => matches(row, option));
    const field = (row as Record<string, unknown>)[key];
    if (value instanceof Object && 'in' in value)
      return (value as { in: unknown[] }).in.includes(field);
    return field === value;
  });
}

function harness(
  options: {
    credentials?: CredentialRow[];
    isEnabled?: boolean;
    isLocked?: boolean;
    posts?: PostRow[];
    refusedPlatforms?: Platform[];
    saveError?: Error;
    settingsError?: Error;
  } = {},
) {
  const posts = options.posts ?? [post()];
  const credentials = options.credentials ?? channels();
  const requests: RepurposePostParams[] = [];
  const saves: string[] = [];
  const warnings: { context: Record<string, unknown>; message: string }[] = [];
  const state = { saveError: options.saveError };

  const prisma = {
    credential: {
      findMany: async ({
        orderBy,
        take,
        where,
      }: {
        orderBy: { createdAt: 'asc' };
        take: number;
        where: Where;
      }) =>
        credentials
          .filter((row) => matches(row, where))
          .sort((a, b) =>
            orderBy.createdAt === 'asc'
              ? a.createdAt.getTime() - b.createdAt.getTime()
              : 0,
          )
          .slice(0, take),
    },
    organizationSetting: {
      findFirst: async ({ where }: { where: Where }) => {
        if (options.settingsError) throw options.settingsError;
        return where.organizationId === 'org-a'
          ? { isBreakoutRepurposeDraftsEnabled: options.isEnabled ?? true }
          : null;
      },
    },
    post: {
      findFirst: async ({ where }: { where: Where }) =>
        posts.find((row) => matches(row, where)) ?? null,
      findMany: async ({
        distinct,
        take,
        where,
      }: {
        distinct: ['platform'];
        take: number;
        where: Where;
      }) =>
        posts
          .filter((row) => matches(row, where))
          .filter(
            (row, index, rows) =>
              !distinct.includes('platform') ||
              rows.findIndex((other) => other.platform === row.platform) ===
                index,
          )
          .slice(0, take),
    },
  } as unknown as PrismaService;

  const locks = new Set<string>();
  const cache = {
    withLock: async <T>(key: string, fn: () => Promise<T>) => {
      if (options.isLocked || locks.has(key)) return null;
      locks.add(key);
      try {
        return await fn();
      } finally {
        locks.delete(key);
      }
    },
  } as unknown as CacheService;

  const library = {
    resolveBreakoutPost: async (
      sourcePostId: string,
      context: { brandId: string; organizationId: string },
    ) => {
      saves.push(sourcePostId);
      if (state.saveError) throw state.saveError;
      const id = `saved-${sourcePostId}`;
      if (!posts.some((row) => row.id === id))
        posts.push(
          post({
            brandId: context.brandId,
            id,
            organizationId: context.organizationId,
          }),
        );
      return id;
    },
  } as unknown as SourcePostLibraryService;

  const repurposer = {
    repurpose: async (params: RepurposePostParams) => {
      requests.push(params);
      if (options.refusedPlatforms?.includes(params.platform))
        throw new BadRequestException('Caption too long for this channel');
      const draft = post({
        id: `draft-${params.platform}-${requests.length}`,
        originalPostId: params.postId,
        platform: params.platform,
      });
      posts.push(draft);
      return { adjustments: [], draft };
    },
  } as unknown as PostRepurposeService;

  const logger = {
    log: () => undefined,
    warn: (message: string, context: Record<string, unknown>) => {
      warnings.push({ context, message });
    },
  } as unknown as LoggerService;

  const values: string[] = [];
  const listener = new BreakoutRepurposeDraftsListener(
    prisma,
    cache,
    library,
    repurposer,
    logger,
    {
      update: async (_ref: unknown, input: { value: string }) =>
        values.push(input.value),
    } as never,
  );
  return { values, listener, posts, requests, saves, state, warnings };
}

const draftsOf = (posts: PostRow[], postId: string) =>
  posts
    .filter((row) => row.originalPostId === postId)
    .map((row) => row.platform)
    .sort();

describe('BreakoutRepurposeDraftsListener', () => {
  it('serializes different winners sharing a group without blocking unrelated groups', async () => {
    const h = harness({
      posts: [
        post({ groupId: 'g' }),
        post({ id: 'b', groupId: 'g', platform: Platform.LINKEDIN }),
        post({ id: 'c', groupId: 'other' }),
      ],
    });
    await Promise.all(
      [
        winner(),
        winner({ postId: 'b', responseId: 'b', platform: Platform.LINKEDIN }),
        winner({ postId: 'c', responseId: 'c' }),
      ].map((event) => h.listener.handleWinnerDetected(event)),
    );
    expect(
      h.requests
        .filter((r) => r.platform === Platform.TWITTER)
        .map((r) => r.postId)
        .sort(),
    ).toEqual(['c', 'post-a']);
  });

  it.each([
    { parentId: 'root' },
    { targetSettings: { extensionCapture: { publicationKind: 'reply' } } },
  ])('rejects a reply at execution time %j', async (fields) => {
    const h = harness({ posts: [post(fields)] });
    expect(await h.listener.draft(winner())).toEqual([]);
  });

  it('notes a failed copy on the original offer and clears the note on recovery', async () => {
    const h = harness({
      posts: [],
      saveError: new BadRequestException('expired'),
    });
    const event = winner({
      postId: null,
      sourcePostId: 'native-a',
      offer: { id: 'activity', value: 'Winner', currentValue: 'Winner' },
    });
    await h.listener.handleWinnerDetected(event);
    expect(h.warnings[0]?.context.error).toBe('expired');
    expect(h.values[0]).toContain('Drafts were not created');
    await h.listener.handleWinnerDetected({
      ...event,
      offer: { id: 'activity', value: 'Winner', currentValue: h.values[0] },
    });
    expect(h.values).toHaveLength(1);
    h.state.saveError = undefined;
    await h.listener.handleWinnerDetected({
      ...event,
      offer: { id: 'activity', value: 'Winner', currentValue: h.values[0] },
    });
    expect(h.values[1]).toBe('Winner');
  });

  it('saves nothing for an organization that has not opted in', async () => {
    const h = harness({ isEnabled: false });

    await expect(h.listener.draft(winner())).resolves.toEqual([]);

    expect(h.posts).toEqual([post()]);
    expect(h.requests).toEqual([]);
  });

  it("drafts the post for each of the brand's other connected channels", async () => {
    const h = harness();

    const drafted = await h.listener.draft(winner());

    expect(drafted).toHaveLength(2);
    expect(draftsOf(h.posts, 'post-a')).toEqual([
      Platform.LINKEDIN,
      Platform.TWITTER,
    ]);
    // Deterministic means no credits; each channel gets its oldest account.
    expect(h.requests).toEqual([
      {
        credentialId: 'linkedin-old',
        mode: PostRepurposeMode.DETERMINISTIC,
        organizationId: 'org-a',
        platform: Platform.LINKEDIN,
        postId: 'post-a',
        userId: 'user-a',
      },
      {
        credentialId: 'x-a',
        mode: PostRepurposeMode.DETERMINISTIC,
        organizationId: 'org-a',
        platform: Platform.TWITTER,
        postId: 'post-a',
        userId: 'user-a',
      },
    ]);
  });

  it('drafts once across repeat collections of the same breakout', async () => {
    const h = harness();

    await h.listener.draft(winner());
    await expect(h.listener.draft(winner())).resolves.toEqual([]);

    expect(draftsOf(h.posts, 'post-a')).toEqual([
      Platform.LINKEDIN,
      Platform.TWITTER,
    ]);
  });

  it('does not bring back a draft the member deleted', async () => {
    const h = harness({
      posts: [
        post(),
        post({
          id: 'draft-deleted',
          isDeleted: true,
          originalPostId: 'post-a',
          platform: Platform.LINKEDIN,
        }),
      ],
    });

    await h.listener.draft(winner());

    expect(h.requests.map((request) => request.platform)).toEqual([
      Platform.TWITTER,
    ]);
  });

  it('leaves a channel the post was already published to as part of its group', async () => {
    const h = harness({
      posts: [
        post({ groupId: 'group-a' }),
        post({
          groupId: 'group-a',
          id: 'post-linkedin',
          platform: Platform.LINKEDIN,
        }),
      ],
    });

    await h.listener.draft(winner());

    expect(h.requests.map((request) => request.platform)).toEqual([
      Platform.TWITTER,
    ]);
  });

  it('sees every held channel when one channel holds the post twice', async () => {
    const h = harness({
      posts: [
        post({ groupId: 'group-a' }),
        post({
          groupId: 'group-a',
          id: 'post-linkedin',
          platform: Platform.LINKEDIN,
        }),
        post({
          id: 'draft-linkedin',
          isDeleted: true,
          originalPostId: 'post-a',
          platform: Platform.LINKEDIN,
        }),
        post({
          id: 'draft-x',
          originalPostId: 'post-a',
          platform: Platform.TWITTER,
        }),
      ],
    });

    await expect(h.listener.draft(winner())).resolves.toEqual([]);
    expect(h.requests).toEqual([]);
  });

  it('keeps drafting the other channels when one channel refuses the post', async () => {
    const h = harness({ refusedPlatforms: [Platform.LINKEDIN] });

    await expect(h.listener.draft(winner())).resolves.toEqual([
      'draft-twitter-2',
    ]);

    expect(draftsOf(h.posts, 'post-a')).toEqual([Platform.TWITTER]);
    expect(h.warnings).toEqual([
      {
        context: expect.objectContaining({
          error: 'Caption too long for this channel',
          platform: Platform.LINKEDIN,
        }),
        message: 'Breakout draft was not saved for a channel',
      },
    ]);
  });

  it('saves a native post to the Library before drafting it', async () => {
    const h = harness({ posts: [] });

    await h.listener.draft(winner({ postId: null, sourcePostId: 'native-a' }));

    expect(h.saves).toEqual(['native-a']);
    expect(draftsOf(h.posts, 'saved-native-a')).toEqual([
      Platform.LINKEDIN,
      Platform.TWITTER,
    ]);
  });

  it('drafts a native video on a later collection once its copy is done', async () => {
    const h = harness({
      posts: [],
      saveError: new SourcePostMediaPendingError('Save the post again'),
    });
    const native = winner({ postId: null, sourcePostId: 'native-a' });

    await expect(h.listener.draft(native)).resolves.toEqual([]);
    expect(h.posts).toEqual([]);
    expect(h.warnings).toEqual([]);

    h.state.saveError = undefined;
    await h.listener.draft(native);

    expect(draftsOf(h.posts, 'saved-native-a')).toEqual([
      Platform.LINKEDIN,
      Platform.TWITTER,
    ]);
  });

  it('never tries to save a native TikTok post, which has no video file to keep', async () => {
    const h = harness({ posts: [] });

    await expect(
      h.listener.draft(
        winner({
          platform: Platform.TIKTOK,
          postId: null,
          sourcePostId: 'native-tiktok',
        }),
      ),
    ).resolves.toEqual([]);

    expect(h.saves).toEqual([]);
  });

  it.each([
    ['a post from another brand', winner({ brandId: 'brand-b' })],
    ['a deleted post', winner({ postId: 'post-deleted' })],
    ['a post of another organization', winner({ organizationId: 'org-b' })],
  ])('drafts nothing for %s', async (_name, event) => {
    const h = harness({
      posts: [post(), post({ id: 'post-deleted', isDeleted: true })],
    });

    await expect(h.listener.draft(event)).resolves.toEqual([]);
    expect(h.requests).toEqual([]);
  });

  it('drafts nothing while the other process holds the breakout', async () => {
    const h = harness({ isLocked: true });

    await h.listener.handleWinnerDetected(winner());

    expect(h.posts).toEqual([post()]);
  });

  it('does not fail the collection when drafting fails', async () => {
    const h = harness({ settingsError: new Error('database down') });

    await expect(
      h.listener.handleWinnerDetected(winner()),
    ).resolves.toBeUndefined();
    expect(h.warnings).toEqual([
      {
        context: expect.objectContaining({
          error: 'database down',
          organizationId: 'org-a',
          responseId: 'response-a',
        }),
        message: 'Breakout drafts were not saved',
      },
    ]);
  });
});
