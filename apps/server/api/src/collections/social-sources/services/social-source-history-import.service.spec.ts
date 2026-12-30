import { runWithActionOrigin } from '@api/action-origin/action-origin.context';
import {
  IN_APP_CALLERS,
  OUTSIDE_CALLERS,
} from '@api/action-origin/youtube-app-only.testing';
import { createSocialSourcesWorld } from '@api/collections/social-sources/services/social-sources.world.testing';
import type { CollectedSourcePost } from '@api/services/source-collector/source-collector.types';
import type { Row } from '@api/shared/testing/in-memory-tables';
import {
  ActivityKey,
  SocialSourcePlatform,
  SocialSourceType,
} from '@genfeedai/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.unmock('@genfeedai/prisma');

const DAY_MS = 24 * 60 * 60 * 1000;
const NOW = new Date('2026-10-01T10:00:00Z');
const LATER = new Date('2026-10-01T10:05:00Z');
const REQUEST = { credentialId: 'credential-1', organizationId: 'org-1' };
const OWN_SOURCE = {
  credentialId: 'credential-1',
  handle: 'brandhandle',
  platform: SocialSourcePlatform.INSTAGRAM,
  sourceType: SocialSourceType.OWN_ACCOUNT,
  userId: 'user-1',
};

type World = ReturnType<typeof createSocialSourcesWorld>;

const post = (id: string): Partial<CollectedSourcePost> => ({
  authorUsername: 'brandhandle',
  id,
  platform: SocialSourcePlatform.INSTAGRAM,
  text: `Post ${id}`,
});
/** What the brand can read back about its imports, oldest first. */
const history = (world: World) =>
  world.table('activity').map((row) => ({
    entityId: row.entityId,
    key: row.action,
    userId: row.userId,
    value: JSON.parse(String((row.data as Row).value)),
  }));
const importOf = (source: Row) => (source.metadata as Row).historyImport;

beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
});
afterEach(() => {
  vi.useRealTimers();
});

describe('scheduling a history import', () => {
  it('follows the connected account and queues its last 90 days', async () => {
    const world = createSocialSourcesWorld();
    const result = await world.imports.scheduleForCredential(REQUEST);

    const [source] = world.table('socialSource');
    expect(result).toEqual({ sourceId: source.id, status: 'scheduled' });
    expect(source).toMatchObject({
      avatarUrl: 'https://cdn.example.com/avatar.png',
      brandId: 'brand-1',
      credentialId: 'credential-1',
      displayName: 'Brand',
      externalId: 'ig-123',
      handle: 'brandhandle',
      isActive: true,
      metadata: {
        historyImport: {
          credentialId: 'credential-1',
          requestedAt: NOW.toISOString(),
          status: 'scheduled',
          windowDays: 90,
        },
      },
      organizationId: 'org-1',
      platform: 'instagram',
      profileUrl: 'https://www.instagram.com/brandhandle',
      sourceType: 'own-account',
      userId: 'user-1',
    });
    expect([...world.jobs]).toEqual([
      [
        `social-source-history-import-${source.id}`,
        {
          request: {
            brandId: 'brand-1',
            credentialId: 'credential-1',
            limit: 300,
            organizationId: 'org-1',
            sourceId: source.id,
            userId: 'user-1',
            windowDays: 90,
          },
          state: 'waiting',
        },
      ],
    ]);
    expect(history(world)).toEqual([
      {
        entityId: source.id,
        key: ActivityKey.SOCIAL_HISTORY_IMPORT_SCHEDULED,
        userId: 'user-1',
        value: {
          credentialId: 'credential-1',
          handle: 'brandhandle',
          limit: 300,
          platform: 'instagram',
          windowDays: 90,
        },
      },
    ]);
  });

  it('uses the account name when the login has no handle', async () => {
    const world = createSocialSourcesWorld();
    Object.assign(world.credential, {
      externalHandle: null,
      username: ' OtherName ',
    });
    await world.imports.scheduleForCredential(REQUEST);

    expect(world.table('socialSource')[0].handle).toBe('othername');
  });

  it('moves a followed account to its new login without an import', async () => {
    const world = createSocialSourcesWorld();
    world.store('credential', { id: 'deleted-login', isDeleted: true });
    const stored = { ...OWN_SOURCE, credentialId: 'deleted-login' };
    const source = world.store('socialSource', stored);
    const other = world.store('socialSource', { ...stored, handle: 'other' });
    world.credential.isHistoryImportRequested = false;

    expect(await world.imports.scheduleForCredential(REQUEST)).toEqual({
      skipReason: 'not_requested',
      status: 'skipped',
    });
    expect(source.credentialId).toBe('credential-1');
    expect(other.credentialId).toBe('deleted-login');
    expect(world.jobs.size).toBe(0);
  });

  it.each([
    [
      'declined at connect',
      { isHistoryImportRequested: false },
      'not_requested',
    ],
    ['on Facebook', { platform: 'FACEBOOK' }, 'unsupported_platform'],
    ['on Threads', { platform: 'THREADS' }, 'unsupported_platform'],
    ['without a handle', { externalHandle: ' @ ' }, 'missing_handle'],
  ])(
    'skips an account %s and says why in the history',
    async (_case, credential, skipReason) => {
      const world = createSocialSourcesWorld();
      Object.assign(world.credential, credential);

      expect(await world.imports.scheduleForCredential(REQUEST)).toEqual({
        skipReason,
        status: 'skipped',
      });
      expect(world.table('socialSource')).toEqual([]);
      expect(world.jobs.size).toBe(0);
      expect(history(world)).toEqual([
        {
          entityId: 'credential-1',
          key: ActivityKey.SOCIAL_HISTORY_IMPORT_SKIPPED,
          userId: 'user-1',
          value: expect.objectContaining({
            credentialId: 'credential-1',
            skipReason,
          }),
        },
      ]);
    },
  );

  it('imports when no choice was made at connect', async () => {
    const world = createSocialSourcesWorld();
    world.credential.isHistoryImportRequested = null;

    expect(await world.imports.scheduleForCredential(REQUEST)).toMatchObject({
      status: 'scheduled',
    });
  });

  it('imports for whoever asks, even when declined at connect', async () => {
    const world = createSocialSourcesWorld();
    world.credential.isHistoryImportRequested = false;
    await world.imports.scheduleForCredential({
      ...REQUEST,
      brandId: 'brand-1',
      isRequestedByUser: true,
      userId: 'user-2',
    });

    expect([...world.jobs.values()]).toMatchObject([
      { request: { userId: 'user-2' } },
    ]);
    expect(history(world)).toMatchObject([{ userId: 'user-2' }]);
  });

  it.each([
    ['another brand', { brandId: 'brand-2' }, {}, {}],
    ['another organization', { organizationId: 'org-2' }, {}, {}],
    ['a removed account', {}, { isDeleted: true }, {}],
    ['an account without a brand', {}, { brandId: null }, {}],
    ['an account nobody connected', {}, { userId: null }, {}],
    ['a removed brand', {}, {}, { isDeleted: true }],
    ['a brand that moved away', {}, {}, { organizationId: 'org-2' }],
    [
      'an account left behind by a brand that moved',
      { organizationId: 'org-2' },
      {},
      { organizationId: 'org-2' },
    ],
  ])('touches nothing for %s', async (_case, request, credential, brand) => {
    const world = createSocialSourcesWorld();
    Object.assign(world.credential, credential);
    Object.assign(world.table('brand')[0], brand);

    expect(
      await world.imports.scheduleForCredential({
        ...REQUEST,
        isRequestedByUser: true,
        ...request,
      }),
    ).toEqual({ skipReason: 'credential_unavailable', status: 'skipped' });
    expect(world.table('socialSource')).toEqual([]);
    expect(world.table('activity')).toEqual([]);
    expect(world.jobs.size).toBe(0);
  });

  it.each([
    ['followed', { isActive: false }],
    ['removed', { isDeleted: true }],
    ['renamed', { handle: 'oldhandle' }],
    ['connected with another login', { credentialId: 'credential-0' }],
  ])(
    'takes up the source it already %s instead of adding one',
    async (_case, stored) => {
      const world = createSocialSourcesWorld();
      const source = world.store('socialSource', {
        ...OWN_SOURCE,
        metadata: { historyImport: { importedCount: 9 }, keep: true },
        ...stored,
      });

      expect(await world.imports.scheduleForCredential(REQUEST)).toEqual({
        sourceId: source.id,
        status: 'scheduled',
      });
      expect(world.table('socialSource')).toHaveLength(1);
      expect(source).toMatchObject({
        credentialId: 'credential-1',
        displayName: 'Brand',
        handle: 'brandhandle',
        isActive: true,
        isDeleted: false,
        profileUrl: 'https://www.instagram.com/brandhandle',
      });
      expect(source.metadata).toEqual({
        historyImport: {
          credentialId: 'credential-1',
          requestedAt: NOW.toISOString(),
          status: 'scheduled',
          windowDays: 90,
        },
        keep: true,
      });
    },
  );

  it('keeps what is known of the account when the login says nothing', async () => {
    const world = createSocialSourcesWorld();
    Object.assign(world.credential, {
      externalAvatar: null,
      externalId: null,
      externalName: null,
    });
    const known = { avatarUrl: 'known', displayName: 'Known', externalId: '7' };
    const source = world.store('socialSource', { ...OWN_SOURCE, ...known });
    await world.imports.scheduleForCredential(REQUEST);

    expect(source).toMatchObject(known);
  });

  it('prefers the live source over a removed one', async () => {
    const world = createSocialSourcesWorld();
    const removed = world.store('socialSource', {
      ...OWN_SOURCE,
      isDeleted: true,
    });
    const live = world.store('socialSource', OWN_SOURCE);

    expect(await world.imports.scheduleForCredential(REQUEST)).toMatchObject({
      sourceId: live.id,
    });
    expect(removed.isDeleted).toBe(true);
  });

  it.each([
    ['someone followed as an account', { sourceType: 'account' }],
    ['of another brand', { brandId: 'brand-2' }],
    ['of another organization', { organizationId: 'org-2' }],
    ['of another platform', { platform: 'tiktok' }],
  ])('leaves the source %s alone', async (_case, stored) => {
    const world = createSocialSourcesWorld();
    // Two organizations cannot hold the same brand, so this one is removed.
    const other = world.store('socialSource', {
      ...OWN_SOURCE,
      isDeleted: 'organizationId' in stored,
      ...stored,
    });
    const before = structuredClone(other);
    await world.imports.scheduleForCredential(REQUEST);

    expect(world.table('socialSource')).toHaveLength(2);
    expect(other).toEqual(before);
  });

  it('reports a source that disappears while it is taken up', async () => {
    const world = createSocialSourcesWorld();
    const source = world.store('socialSource', OWN_SOURCE);
    world.onQuery = (statement) => {
      if (statement === 'socialSource.updateMany') source.isDeleted = true;
    };

    await expect(world.imports.scheduleForCredential(REQUEST)).rejects.toThrow(
      'disappeared while scheduling',
    );
    expect(world.jobs.size).toBe(0);
  });

  it('still queues the import when its history cannot be written', async () => {
    const world = createSocialSourcesWorld();
    world.onQuery = (statement) => {
      if (statement === 'activity.create') throw new Error('no database');
    };

    expect(await world.imports.scheduleForCredential(REQUEST)).toMatchObject({
      status: 'scheduled',
    });
    expect(world.jobs.size).toBe(1);
  });

  it('refuses callers outside the app a YouTube import, and nobody inside', async () => {
    const world = createSocialSourcesWorld();
    world.credential.platform = 'YOUTUBE';
    const schedule = () => world.imports.scheduleForCredential(REQUEST);

    for (const [, caller] of OUTSIDE_CALLERS)
      await expect(runWithActionOrigin(caller, schedule)).rejects.toMatchObject(
        { response: { code: 'youtube_app_only' } },
      );
    expect(world.table('socialSource')).toEqual([]);
    expect(world.jobs.size).toBe(0);

    for (const [, caller] of IN_APP_CALLERS)
      await expect(
        runWithActionOrigin(caller, schedule),
      ).resolves.toMatchObject({ status: 'scheduled' });
  });
});

describe('running a history import', () => {
  it('stores the posts and says when it ran and what it found', async () => {
    const world = createSocialSourcesWorld();
    const { sourceId } = await world.imports.scheduleForCredential(REQUEST);
    const [source] = world.table('socialSource');
    source.metadata = { ...(source.metadata as Row), keep: true };
    const started = new Date(NOW.getTime() + 1000);
    vi.setSystemTime(started);
    let whileRunning: unknown;
    world.collect = async () => {
      whileRunning = structuredClone(importOf(source));
      vi.setSystemTime(LATER);
      return [post('2'), post('1')];
    };

    expect(await world.runImport(sourceId)).toEqual({
      importedCount: 2,
      provider: 'brand-oauth',
      rejectedCount: 0,
      sourceId,
    });
    expect(world.reads).toMatchObject([
      {
        context: {
          credentialId: 'credential-1',
          limit: 300,
          since: new Date(started.getTime() - 90 * DAY_MS),
        },
        handle: 'brandhandle',
        platform: 'instagram',
      },
    ]);
    expect(world.table('sourcePost').map((row) => row.externalId)).toEqual([
      '2',
      '1',
    ]);
    const requested = {
      credentialId: 'credential-1',
      requestedAt: NOW.toISOString(),
      startedAt: started.toISOString(),
      windowDays: 90,
    };
    expect(whileRunning).toEqual({ ...requested, status: 'running' });
    expect(source.metadata).toEqual({
      historyImport: {
        ...requested,
        completedAt: LATER.toISOString(),
        error: null,
        importedCount: 2,
        provider: 'brand-oauth',
        rejectedCount: 0,
        status: 'completed',
      },
      keep: true,
    });
    expect(history(world)[1]).toEqual({
      entityId: sourceId,
      key: ActivityKey.SOCIAL_HISTORY_IMPORT_COMPLETED,
      userId: 'user-1',
      value: {
        credentialId: 'credential-1',
        handle: 'brandhandle',
        importedCount: 2,
        platform: 'instagram',
        provider: 'brand-oauth',
        rejectedCount: 0,
      },
    });
  });

  it('tells the person who connected the account when it fails, and can run again', async () => {
    const world = createSocialSourcesWorld();
    const { sourceId } = await world.imports.scheduleForCredential(REQUEST);
    const [source] = world.table('socialSource');
    world.collect = async () => {
      throw Object.assign(new Error('Forbidden'), { status: 403 });
    };
    const { failure } = await world.runImport(sourceId);

    expect(failure).toContain('All source collectors failed');
    expect(importOf(source)).toEqual({
      completedAt: NOW.toISOString(),
      credentialId: 'credential-1',
      error: failure,
      requestedAt: NOW.toISOString(),
      startedAt: NOW.toISOString(),
      status: 'failed',
      windowDays: 90,
    });
    expect(history(world)[1]).toEqual({
      entityId: sourceId,
      key: ActivityKey.SOCIAL_HISTORY_IMPORT_FAILED,
      userId: 'user-1',
      value: {
        credentialId: 'credential-1',
        error: failure,
        handle: 'brandhandle',
        platform: 'instagram',
      },
    });
    expect(world.table('notificationDelivery')).toMatchObject([
      { channel: 'in_app', userId: 'user-1' },
    ]);

    world.collect = async () => [post('1')];
    await world.imports.scheduleForCredential(REQUEST);
    await world.runImport(sourceId);
    expect(importOf(source)).toMatchObject({
      error: null,
      importedCount: 1,
      status: 'completed',
    });
  });

  it('cuts a very long error short', async () => {
    const world = createSocialSourcesWorld();
    const { sourceId } = await world.imports.scheduleForCredential(REQUEST);
    world.onQuery = (statement) => {
      if (statement === 'sourcePost.findMany') throw new Error('e'.repeat(900));
    };
    world.collect = async () => [post('1')];

    await expect(world.runImport(sourceId)).rejects.toThrow('e'.repeat(900));
    expect(importOf(world.table('socialSource')[0])).toMatchObject({
      error: 'e'.repeat(500),
    });
    expect(history(world)[1].value.error).toBe('e'.repeat(500));
  });

  it('keeps a request made while it runs', async () => {
    const world = createSocialSourcesWorld();
    const { sourceId } = await world.imports.scheduleForCredential(REQUEST);
    const [source] = world.table('socialSource');
    world.store('credential', {
      ...world.credential,
      id: 'credential-2',
    });
    world.collect = async () => {
      vi.setSystemTime(LATER);
      await world.imports.scheduleForCredential({
        ...REQUEST,
        credentialId: 'credential-2',
      });
      return [];
    };
    await world.runImport(sourceId);

    expect(importOf(source)).toMatchObject({
      credentialId: 'credential-2',
      requestedAt: LATER.toISOString(),
      status: 'completed',
    });
  });

  it('writes nothing to a source removed while it runs', async () => {
    const world = createSocialSourcesWorld();
    const { sourceId } = await world.imports.scheduleForCredential(REQUEST);
    const [source] = world.table('socialSource');
    world.collect = async () => {
      source.isDeleted = true;
      return [];
    };

    await expect(world.runImport(sourceId)).rejects.toThrow();
    expect(importOf(source)).toMatchObject({ status: 'running' });
  });
});
