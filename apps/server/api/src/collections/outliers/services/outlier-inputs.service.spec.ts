import { runWithActionOrigin } from '@api/action-origin/action-origin.context';
import { YoutubeAppOnlyException } from '@api/action-origin/youtube-app-only.policy';
import {
  IN_APP_CALLERS,
  OUTSIDE_CALLERS,
} from '@api/action-origin/youtube-app-only.testing';
import {
  normalizeOutlierContentType,
  OutlierInputsService,
  readOutlierFlag,
} from '@api/collections/outliers/services/outlier-inputs.service';
import { asPrismaService } from '@libs/prisma/prisma.mock';

describe('Outlier inputs', () => {
  it.each([
    ['tweet', 'caption'],
    ['text', 'caption'],
    ['post', 'caption'],
    ['reel', 'video'],
    ['short', 'video'],
    ['photo', 'image'],
    ['story', 'image'],
    ['article', 'article'],
    ['document', 'document'],
  ])('canonicalizes %s', (input, output) =>
    expect(normalizeOutlierContentType(input)).toBe(output),
  );
  it('preserves unknown booleans', () => {
    expect(readOutlierFlag({}, ['isPinned'])).toBeNull();
    expect(readOutlierFlag({ isPinned: 'false' }, ['isPinned'])).toBeNull();
    expect(readOutlierFlag({ isPinned: false }, ['isPinned'])).toBe(false);
  });
  it('rejects a deleted or cross-tenant account before history reads', async () => {
    const credential = { findFirst: vi.fn().mockResolvedValue(null) };
    const service = new OutlierInputsService(
      asPrismaService({
        brand: { findFirst: vi.fn().mockResolvedValue({ id: 'brand' }) },
        credential,
      }),
    );
    await expect(
      service.authorize({
        organizationId: 'org',
        brandId: 'brand',
        accountType: 'credential',
        accountId: 'other',
      }),
    ).rejects.toThrow();
    expect(credential.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          organizationId: 'org',
          brandId: 'brand',
          id: 'other',
          isDeleted: false,
        },
      }),
    );
  });
});

const account = {
  organizationId: 'org',
  brandId: 'brand',
  accountType: 'credential' as const,
  accountId: 'account',
  platform: 'twitter',
};
function inputHarness() {
  const sourcePost = { findMany: vi.fn().mockResolvedValue([]) };
  const postAnalytics = { findMany: vi.fn().mockResolvedValue([]) };
  const socialSource = {
    findMany: vi.fn().mockResolvedValue([{ id: 'source' }]),
  };
  const socialMessage = { findMany: vi.fn().mockResolvedValue([]) };
  const queryRaw = vi.fn().mockResolvedValue([{ id: 'latest' }]);
  return {
    queryRaw,
    sourcePost,
    postAnalytics,
    socialSource,
    service: new OutlierInputsService(
      asPrismaService({
        sourcePost,
        postAnalytics,
        socialMessage,
        socialSource,
        $queryRaw: queryRaw,
      }),
    ),
  };
}
describe('outlier account history adapters', () => {
  it('deduplicates own-source and analytics by external ID, preferring own on timestamp ties', async () => {
    const h = inputHarness();
    const at = new Date('2026-01-01');
    h.sourcePost.findMany.mockResolvedValue([
      {
        id: 'sp',
        sourceId: 'source',
        externalId: 'external',
        contentType: 'tweet',
        publishedAt: at,
        metrics: { views: 100 },
        raw: { is_pinned: true },
        updatedAt: at,
        collectedAt: at,
      },
    ]);
    h.postAnalytics.findMany.mockResolvedValue([
      {
        id: 'analytics',
        credentialId: 'account',
        totalViews: 200,
        metricAvailability: { views: 'observed' },
        isPinned: null,
        isPromoted: null,
        updatedAt: at,
        post: {
          id: 'post',
          credentialId: 'account',
          externalId: 'external',
          category: 'TEXT',
          publishedAt: at,
          publicationDate: null,
        },
      },
    ]);
    const result = await h.service.read(account);
    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({
      postId: 'post',
      sourcePostId: null,
      views: 200,
      contentType: 'caption',
      isPinned: null,
    });
    expect(h.postAnalytics.findMany.mock.calls[0][0].where).toMatchObject({
      organizationId: 'org',
      brandId: 'brand',
      isDeleted: false,
      platform: 'TWITTER',
    });
  });
  it('marks replies and thread segments from imports and analytics, whichever source wins', async () => {
    const h = inputHarness();
    const at = new Date('2026-01-01');
    const imported = (externalId: string, raw: unknown, text = 'Hello') => ({
      id: `sp-${externalId}`,
      sourceId: 'source',
      externalId,
      contentType: 'tweet',
      publishedAt: at,
      metrics: { views: 100 },
      raw,
      text,
      updatedAt: at,
      collectedAt: at,
    });
    h.sourcePost.findMany.mockResolvedValue([
      imported('standalone', { authorId: 'me', inReplyToId: null }),
      imported('reply', { authorId: 'me', inReplyToId: 'someone' }),
      imported('segment', { authorId: 'me', inReplyToId: 'me' }),
      // Analytics is newer and carries no reply state of its own.
      imported('merged', { authorId: 'me', inReplyToId: 'someone' }),
    ]);
    const analytics = (
      externalId: string,
      post: { parentId: string | null; targetSettings: unknown },
    ) => ({
      id: `analytics-${externalId}`,
      credentialId: 'account',
      totalViews: 200,
      metricAvailability: { views: 'observed' },
      isPinned: null,
      isPromoted: null,
      updatedAt: new Date('2026-01-02'),
      post: {
        id: `post-${externalId}`,
        credentialId: 'account',
        externalId,
        category: 'TEXT',
        publishedAt: at,
        publicationDate: null,
        ...post,
      },
    });
    h.postAnalytics.findMany.mockResolvedValue([
      analytics('captured', {
        parentId: null,
        targetSettings: { extensionCapture: { publicationKind: 'reply' } },
      }),
      analytics('child', { parentId: 'parent', targetSettings: null }),
      analytics('merged', { parentId: null, targetSettings: null }),
    ]);
    const result = await h.service.read(account);
    const replyState = Object.fromEntries(
      result.map((observation) => [observation.id, observation.isReply]),
    );
    expect(replyState).toEqual({
      'twitter:captured': true,
      'twitter:child': true,
      'twitter:merged': true,
      'twitter:reply': true,
      'twitter:segment': true,
      'twitter:standalone': false,
    });
    expect(h.postAnalytics.findMany.mock.calls[0][0].select.post).toEqual({
      select: expect.objectContaining({ parentId: true, targetSettings: true }),
    });
  });
  it('uses latest observations and keeps unavailable views and missing dates invalid', async () => {
    const h = inputHarness();
    h.postAnalytics.findMany.mockResolvedValue(
      [1, 2].map((i) => ({
        id: `a${i}`,
        credentialId: 'account',
        totalViews: i * 100,
        metricAvailability: { views: i === 2 ? 'unavailable' : 'observed' },
        isPinned: null,
        isPromoted: null,
        updatedAt: new Date(i * 1000),
        post: {
          id: 'p',
          credentialId: 'account',
          externalId: 'ext',
          category: 'VIDEO',
          publishedAt: null,
          publicationDate: null,
        },
      })),
    );
    const [result] = await h.service.read(account);
    expect(result.views).toBeNull();
    expect(Number.isNaN(result.publishedAtMs)).toBe(true);
    expect(result.sourceIdentity).toBe('analytics:a2');
  });
  it('never reads own analytics for external accounts and retains canonical flags', async () => {
    const h = inputHarness();
    h.sourcePost.findMany.mockResolvedValue([
      {
        id: 'sp',
        sourceId: 'source',
        externalId: 'ext',
        contentType: 'reel',
        publishedAt: null,
        metrics: { views: 0 },
        raw: { isSponsored: true, pinned: false },
        updatedAt: new Date(),
        collectedAt: new Date(),
      },
    ]);
    const [result] = await h.service.read({
      ...account,
      accountType: 'social_source',
    });
    expect(h.postAnalytics.findMany).not.toHaveBeenCalled();
    expect(result).toMatchObject({
      views: 0,
      isPinned: false,
      isPromoted: true,
      contentType: 'video',
    });
  });
  it('bounds source history to the newest 10000 observations instead of failing the collection', async () => {
    const h = inputHarness();
    h.sourcePost.findMany.mockResolvedValue(
      Array.from({ length: 200 }, (_, i) => ({
        id: String(i),
        sourceId: 'source',
        externalId: String(i),
        contentType: 'caption',
        publishedAt: null,
        metrics: {},
        raw: {},
        updatedAt: new Date(),
        collectedAt: new Date(),
      })),
    );
    const result = await h.service.read(account);
    expect(result.length).toBeLessThanOrEqual(10_000);
    expect(h.sourcePost.findMany).toHaveBeenCalledTimes(50);
  });
  it('bounds analytics observations instead of failing the collection retry', async () => {
    const h = inputHarness();
    h.queryRaw.mockResolvedValue(
      Array.from({ length: 200 }, (_, i) => ({ id: String(i) })),
    );
    h.postAnalytics.findMany.mockResolvedValue(
      Array.from({ length: 200 }, (_, i) => ({
        id: String(i),
        credentialId: 'account',
        metricAvailability: {},
        updatedAt: new Date(),
        post: { id: String(i), credentialId: 'account', category: 'TEXT' },
      })),
    );
    const result = await h.service.read(account);
    expect(result.length).toBeLessThanOrEqual(10_000);
    expect(h.queryRaw.mock.calls.length).toBeGreaterThan(0);
  });
  it('rejects conflicting canonical credential references', async () => {
    const h = inputHarness();
    h.postAnalytics.findMany.mockResolvedValue([
      {
        id: 'a',
        credentialId: 'account',
        post: { credentialId: 'other' },
        metricAvailability: {},
      },
    ]);
    await expect(h.service.read(account)).rejects.toThrow('disagrees');
  });
});

describe('outlier account authorization', () => {
  it('rejects missing, deleted and cross-organization brands before reading account history', async () => {
    const credential = { findFirst: vi.fn() };
    const service = new OutlierInputsService(
      asPrismaService({
        brand: { findFirst: vi.fn().mockResolvedValue(null) },
        credential,
      }),
    );
    await expect(service.authorize(account)).rejects.toThrow('not found');
    expect(credential.findFirst).not.toHaveBeenCalled();
  });
  it('resolves an own source only through its valid linked credential', async () => {
    const credential = {
      findFirst: vi.fn().mockResolvedValue({ platform: 'TWITTER' }),
    };
    const socialSource = {
      findFirst: vi.fn().mockResolvedValue({
        platform: 'twitter',
        sourceType: 'own-account',
        credentialId: 'linked',
      }),
    };
    const service = new OutlierInputsService(
      asPrismaService({
        brand: { findFirst: vi.fn().mockResolvedValue({ id: 'brand' }) },
        credential,
        socialSource,
      }),
    );
    expect(
      await service.authorize({ ...account, accountType: 'social_source' }),
    ).toMatchObject({ accountType: 'credential', accountId: 'linked' });
    expect(credential.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: 'linked',
          organizationId: 'org',
          brandId: 'brand',
          isDeleted: false,
        },
      }),
    );
  });
  it('rejects isolated post containers', async () => {
    const service = new OutlierInputsService(
      asPrismaService({
        brand: { findFirst: vi.fn().mockResolvedValue({ id: 'brand' }) },
        socialSource: {
          findFirst: vi
            .fn()
            .mockResolvedValue({ platform: 'twitter', sourceType: 'post' }),
        },
      }),
    );
    await expect(
      service.authorize({ ...account, accountType: 'social_source' }),
    ).rejects.toThrow('not found');
  });
});

describe('YouTube is available only in the Genfeed app (outlier accounts)', () => {
  const authorize = (platform: 'YOUTUBE' | 'TWITTER') =>
    new OutlierInputsService(
      asPrismaService({
        brand: { findFirst: vi.fn().mockResolvedValue({ id: 'brand' }) },
        credential: { findFirst: vi.fn().mockResolvedValue({ platform }) },
      }),
    ).authorize({
      organizationId: 'org',
      brandId: 'brand',
      accountType: 'credential',
      accountId: 'account',
    });

  it.each(OUTSIDE_CALLERS)(
    'refuses a YouTube account for %s',
    async (_caller, context) => {
      await expect(
        runWithActionOrigin(context, () => authorize('YOUTUBE')),
      ).rejects.toBeInstanceOf(YoutubeAppOnlyException);
    },
  );

  it.each(OUTSIDE_CALLERS)(
    'still authorizes another platform for %s',
    async (_caller, context) => {
      await expect(
        runWithActionOrigin(context, () => authorize('TWITTER')),
      ).resolves.toMatchObject({ platform: 'twitter' });
    },
  );

  it.each(IN_APP_CALLERS)(
    'authorizes a YouTube account for %s',
    async (_caller, context) => {
      await expect(
        runWithActionOrigin(context, () => authorize('YOUTUBE')),
      ).resolves.toMatchObject({ platform: 'youtube' });
    },
  );

  it('authorizes a YouTube account with no caller context', async () => {
    await expect(authorize('YOUTUBE')).resolves.toMatchObject({
      platform: 'youtube',
    });
  });
});
