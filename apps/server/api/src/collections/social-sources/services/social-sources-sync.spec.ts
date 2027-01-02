import { createSocialSourcesWorld } from '@api/collections/social-sources/services/social-sources.world.testing';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import type { CollectedSourcePost } from '@api/services/source-collector/source-collector.types';
import type { Row } from '@api/shared/testing/in-memory-tables';
import {
  SocialSourcePlatform,
  SocialSourceType,
  STREAMER_CHANNELS,
} from '@genfeedai/contracts';
import { HttpStatus, ServiceUnavailableException } from '@nestjs/common';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.unmock('@genfeedai/prisma');

const NOW = new Date('2026-10-01T10:00:00Z');
const SCOPE = { brandId: 'brand-1', organizationId: 'org-1' };
const SOURCE = {
  avatarUrl: 'old avatar',
  displayName: 'Old name',
  externalId: 'old id',
  followersCount: 1,
  handle: 'openai',
  id: 'source-1',
  lastPostExternalId: '9',
  platform: SocialSourcePlatform.TWITTER,
  profileUrl: 'https://x.com/openai',
  userId: 'user-1',
};
const OWN = {
  ...SOURCE,
  credentialId: 'credential-1',
  handle: 'brandhandle',
  platform: SocialSourcePlatform.INSTAGRAM,
  sourceType: SocialSourceType.OWN_ACCOUNT,
};
const POST: CollectedSourcePost = {
  authorAvatarUrl: 'https://cdn.example.com/avatar.png',
  authorDisplayName: 'OpenAI',
  authorFollowersCount: 20,
  authorId: 'author-1',
  authorUsername: 'openai',
  contentType: 'tweet',
  contentUrl: 'https://x.com/openai/status/11',
  createdAt: new Date('2026-09-30T10:00:00Z'),
  hashtags: ['ai'],
  id: '11',
  mediaUrls: ['https://cdn.example.com/image.jpg'],
  metrics: { comments: 1, likes: 20 },
  platform: SocialSourcePlatform.TWITTER,
  text: 'AI source post',
  thumbnailUrl: 'https://cdn.example.com/thumb.jpg',
};

/** The world with one stored source, and what the platform answers for it. */
function createSource(
  stored: Row = {},
  collected: Partial<CollectedSourcePost>[] = [],
) {
  const world = createSocialSourcesWorld();
  const source = world.store('socialSource', { ...SOURCE, ...stored });
  world.collect = async () => collected;
  return { source, world };
}

beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
});
afterEach(() => {
  vi.useRealTimers();
});

describe('syncing a source', () => {
  it('stores the new posts and what they say about the account', async () => {
    const { source, world } = createSource({}, [
      POST,
      { ...POST, authorDisplayName: 'Earlier', id: '10' },
    ]);
    const result = await world.sources.syncSource('source-1', SCOPE);

    expect(world.reads).toEqual([
      {
        context: {
          ...SCOPE,
          credentialId: undefined,
          includeReplies: true,
          includeReposts: false,
          limit: 25,
          since: undefined,
          sinceId: '9',
        },
        handle: 'openai',
        kind: 'timeline',
        platform: 'twitter',
      },
    ]);
    expect(result).toMatchObject({
      count: 2,
      provider: 'brand-oauth',
      rejectedCount: 0,
      source: { id: 'source-1', lastPostExternalId: '11' },
    });
    expect(world.table('sourcePost')).toHaveLength(2);
    expect(world.table('sourcePost')[0]).toMatchObject({
      authorAvatarUrl: 'https://cdn.example.com/avatar.png',
      authorDisplayName: 'OpenAI',
      authorFollowersCount: 20,
      authorHandle: 'openai',
      authorId: 'author-1',
      brandId: 'brand-1',
      contentType: 'tweet',
      externalId: '11',
      hashtags: ['ai'],
      mediaUrls: ['https://cdn.example.com/image.jpg'],
      metrics: { comments: 1, likes: 20 },
      organizationId: 'org-1',
      platform: 'twitter',
      publishedAt: POST.createdAt,
      sourceId: 'source-1',
      sourceUrl: 'https://x.com/openai/status/11',
      text: 'AI source post',
      thumbnailUrl: 'https://cdn.example.com/thumb.jpg',
      userId: 'user-1',
    });
    expect(source).toMatchObject({
      avatarUrl: 'https://cdn.example.com/avatar.png',
      displayName: 'OpenAI',
      externalId: 'author-1',
      followersCount: 20,
      lastPostExternalId: '11',
      lastSyncError: null,
      lastSyncStatus: 'success',
      lastSyncedAt: NOW,
      profileUrl: 'https://x.com/openai',
    });
  });

  it('refreshes a post it already has instead of adding it again', async () => {
    const { world } = createSource({}, [POST]);
    await world.sources.syncSource('source-1', SCOPE);
    world.collect = async () => [{ ...POST, metrics: { likes: 500 } }];
    await world.sources.syncSource('source-1', SCOPE);

    expect(world.table('sourcePost')).toMatchObject([
      { externalId: '11', metrics: { likes: 500 } },
    ]);
  });

  it('keeps what it knew when nothing is new', async () => {
    const { source, world } = createSource();
    await world.sources.syncSource('source-1', SCOPE);

    expect(source).toMatchObject({
      ...SOURCE,
      lastSyncError: 'Sync completed but no posts were collected',
      lastSyncStatus: 'empty',
      lastSyncedAt: NOW,
    });
  });

  it('names the account after its handle when nothing names it', async () => {
    const { source, world } = createSource({ displayName: null });
    await world.sources.syncSource('source-1', SCOPE);

    expect(source.displayName).toBe('openai');
  });

  it.each([
    [undefined, 25],
    [0, 1],
    [60, 60],
    [999, 100],
  ])('asked for %s posts, reads %d', async (limit, read) => {
    const { world } = createSource();
    await world.sources.syncSource('source-1', SCOPE, { limit });

    expect(world.reads[0].context.limit).toBe(read);
  });

  it.each([
    ['a watched streamer', STREAMER_CHANNELS[0].id, undefined],
    ['any other channel', 'ordinary', '9'],
  ])('reads %s on YouTube from the right post', async (_who, handle, from) => {
    const { world } = createSource({
      handle,
      platform: SocialSourcePlatform.YOUTUBE,
    });
    await world.sources.syncSource('source-1', SCOPE);

    expect(world.reads).toMatchObject([
      { handle, kind: 'timeline', platform: 'youtube' },
    ]);
    expect(world.reads[0].context.sinceId).toBe(from);
  });

  it.each([
    [[' '], '1 collected post without'],
    [[' ', ''], '2 collected posts without'],
  ])(
    'skips posts without an id and says how many',
    async (unknown, message) => {
      const { source, world } = createSource(
        { handle: 'ai video', platform: 'threads', sourceType: 'search' },
        [...unknown.map((id) => ({ ...POST, id })), POST],
      );
      const result = await world.sources.syncSource('source-1', SCOPE);

      expect(result).toMatchObject({ count: 1, rejectedCount: unknown.length });
      expect(world.table('sourcePost')).toHaveLength(1);
      expect(source).toMatchObject({
        lastPostExternalId: '11',
        lastSyncError: `Skipped ${message} a stable external identifier`,
        lastSyncStatus: 'success',
      });
    },
  );

  it.each([
    [
      'the platform refuses access',
      Object.assign(new Error('No'), { status: 401 }),
      HttpStatus.FAILED_DEPENDENCY,
      'not authorized (401)',
      'warn',
    ],
    [
      'the platform is down',
      Object.assign(new Error('No'), { status: 503 }),
      HttpStatus.BAD_GATEWAY,
      'unavailable (503)',
      'warn',
    ],
    [
      'the plan does not cover the read',
      new ServiceUnavailableException('research_paid_access_required'),
      HttpStatus.SERVICE_UNAVAILABLE,
      'research_paid_access_required',
      'error',
    ],
    [
      'an earlier read is still being settled',
      new ServiceUnavailableException('research_collection_recovery_pending'),
      HttpStatus.SERVICE_UNAVAILABLE,
      'research_collection_recovery_pending',
      'error',
    ],
  ] as const)(
    'keeps its posts and says why when %s',
    async (_case, fault, status, message, level) => {
      const { source, world } = createSource({}, [POST]);
      await world.sources.syncSource('source-1', SCOPE);
      const later = new Date(NOW.getTime() + 1000);
      vi.setSystemTime(later);
      world.provider = 'apify';
      world.collect = async () => {
        throw fault;
      };
      const error = await world.sources
        .syncSource('source-1', SCOPE)
        .catch((caught: unknown) => caught);

      expect(error).toMatchObject({ status });
      expect(world.table('sourcePost')).toHaveLength(1);
      expect(source).toMatchObject({
        displayName: 'OpenAI',
        lastPostExternalId: '11',
        lastSyncError: expect.stringContaining(message),
        lastSyncStatus: 'failed',
        lastSyncedAt: later,
      });
      expect(world.faults[level]).toContain('Failed to sync social source');
      expect(world.faults[level === 'warn' ? 'error' : 'warn']).not.toContain(
        'Failed to sync social source',
      );
    },
  );

  it.each([
    ['is gone', new NotFoundException('Outlier account'), 'warn', 'error'],
    ['cannot be read', new Error('no database'), 'error', 'warn'],
  ] as const)(
    'reports an account that %s as it should',
    async (_case, fault, level, other) => {
      const { world } = createSource({}, [POST]);
      world.onQuery = (statement) => {
        if (statement === 'sourcePost.findMany') throw fault;
      };

      await expect(world.sources.syncSource('source-1', SCOPE)).rejects.toBe(
        fault,
      );
      expect(world.faults[level]).toContain('Failed to sync social source');
      expect(world.faults[other]).toEqual([]);
    },
  );

  it.each([
    ['imported posts', { sourceType: 'post' }, 'no timeline sync'],
    [
      'a connected timeline',
      { sourceType: 'timeline' },
      'connected timeline refresh',
    ],
  ])('does not sync %s', async (_case, stored, message) => {
    const { world } = createSource(stored);

    await expect(world.sources.syncSource('source-1', SCOPE)).rejects.toThrow(
      message,
    );
    expect(world.reads).toEqual([]);
  });

  it.each([
    ['list', { handle: '1234567890', sourceType: 'list' }],
    [
      'search',
      { handle: 'ai video', platform: 'threads', sourceType: 'search' },
    ],
  ])('reads a %s and keeps its own name', async (kind, stored) => {
    const { source, world } = createSource(stored, [POST]);
    await world.sources.syncSource('source-1', SCOPE);

    expect(world.reads).toMatchObject([
      { context: { ...SCOPE, sinceId: '9' }, handle: stored.handle, kind },
    ]);
    expect(source).toMatchObject({
      ...SOURCE,
      ...stored,
      lastPostExternalId: '11',
      lastSyncStatus: 'success',
    });
  });
});

describe('syncing a brand', () => {
  it('goes on after a source that fails', async () => {
    const { world } = createSource({ handle: 'first' });
    world.store('socialSource', {
      ...SOURCE,
      handle: 'second',
      id: 'source-2',
    });
    const answers = [
      () => {
        throw new Error('first failed');
      },
      () => [POST],
    ];
    world.collect = async () => answers.shift()?.() ?? [];
    const result = await world.sources.syncBrand(SCOPE, { limit: 5 });

    expect(world.reads.map(({ context }) => context.limit)).toEqual([5, 5]);
    expect(result.count).toBe(1);
    expect(result.failures).toEqual([
      { error: expect.stringContaining('failed'), sourceId: 'source-1' },
    ]);
    expect(result.results.map(({ source }) => source.id)).toEqual(['source-2']);
  });

  it('reads only its own active sources', async () => {
    const { world } = createSource();
    for (const [index, row] of [
      { isActive: false },
      { isDeleted: true },
      { sourceType: 'timeline' },
      { brandId: 'brand-2' },
      { organizationId: 'org-2' },
    ].entries())
      world.store('socialSource', {
        ...SOURCE,
        handle: `other-${index}`,
        id: `other-${index}`,
        ...row,
      });
    await world.sources.syncBrand(SCOPE);

    expect(world.reads.map(({ handle }) => handle)).toEqual(['openai']);
  });
});

describe('reading the own account again', () => {
  const evidence = {
    ...POST,
    platform: SocialSourcePlatform.INSTAGRAM,
  };

  it('reads the last 90 days as the connected account', async () => {
    const { source, world } = createSource(OWN, [evidence]);
    const result = await world.sources.resyncOwnAccount(
      await world.sources.findOneScoped('source-1', SCOPE),
    );

    expect(result.count).toBe(1);
    expect(world.reads).toEqual([
      {
        context: {
          ...SCOPE,
          captureBreakoutEvidence: true,
          credentialId: 'credential-1',
          includeReplies: true,
          includeReposts: false,
          limit: 100,
          since: new Date('2026-07-03T10:00:00Z'),
          sinceId: undefined,
        },
        handle: 'brandhandle',
        kind: 'timeline',
        platform: 'instagram',
      },
    ]);
    expect(source.lastPostExternalId).toBe('11');
  });

  it.each([
    ['at Google', { isConnected: false }],
    ['in Genfeed', { isConnected: false, isDeleted: true }],
  ])(
    'reads nothing after access was removed %s, until the channel is connected again',
    async (_where, login) => {
      const { source, world } = createSource(
        { ...OWN, platform: SocialSourcePlatform.YOUTUBE },
        [evidence],
      );
      Object.assign(world.credential, login, {
        dataDeletionDueAt: new Date('2026-10-20T10:00:00Z'),
      });
      const own = await world.sources.findOneScoped('source-1', SCOPE);
      const since = new Date('2026-09-01T00:00:00Z');

      for (const read of [
        () => world.sources.syncSource('source-1', SCOPE),
        () => world.sources.importHistory(own, { limit: 10, since }),
        () => world.sources.resyncOwnAccount(own),
      ])
        await expect(read()).rejects.toMatchObject({ status: 400 });
      expect((await world.sources.syncBrand(SCOPE)).failures).toHaveLength(1);
      expect(world.reads).toEqual([]);
      expect(world.table('sourcePost')).toEqual([]);
      expect(source).toMatchObject({
        lastPostExternalId: '9',
        lastSyncError: expect.stringContaining('Connect it again'),
      });

      Object.assign(world.credential, {
        dataDeletionDueAt: null,
        isConnected: true,
        isDeleted: false,
      });
      await world.sources.syncSource('source-1', SCOPE);
      expect(world.reads).toHaveLength(1);
    },
  );

  it('looks for outliers among own posts only', async () => {
    const lookedFor = async (stored: Row) => {
      const { world } = createSource(stored, [evidence]);
      const statements: string[] = [];
      world.onQuery = (statement) => {
        statements.push(statement);
      };
      await world.sources.syncSource('source-1', SCOPE);
      // Only the outlier check asks whether the organization still exists.
      return statements.includes('organization.findFirst');
    };

    expect(await lookedFor(OWN)).toBe(true);
    expect(await lookedFor({ ...OWN, sourceType: 'account' })).toBe(false);
  });

  it('reads at most 500 posts of the past', async () => {
    const { world } = createSource(OWN);
    await world.sources.importHistory(
      await world.sources.findOneScoped('source-1', SCOPE),
      { limit: 900, since: NOW },
    );

    expect(world.reads[0].context.limit).toBe(500);
  });

  it.each([
    ['someone else', { sourceType: 'account' }, 'own connected accounts'],
    ['no login', { credentialId: null }, 'linked to a connected account'],
  ])('refuses the past of a source with %s', async (_case, row, message) => {
    const { world } = createSource({ ...OWN, ...row });
    const source = await world.sources.findOneScoped('source-1', SCOPE);

    await expect(world.sources.resyncOwnAccount(source)).rejects.toThrow(
      message,
    );
    expect(world.reads).toEqual([]);
  });
});
