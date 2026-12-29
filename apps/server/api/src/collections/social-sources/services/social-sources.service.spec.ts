import { runWithActionOrigin } from '@api/action-origin/action-origin.context';
import {
  IN_APP_CALLERS,
  OUTSIDE_CALLERS,
} from '@api/action-origin/youtube-app-only.testing';
import { SocialSourcesQueryDto } from '@api/collections/social-sources/dto/social-sources-query.dto';
import { createSocialSourcesWorld } from '@api/collections/social-sources/services/social-sources.world.testing';
import type { Row } from '@api/shared/testing/in-memory-tables';
import { tenantReadQuery } from '@api-test/helpers/tenant-read.fixture';
import { SocialSourcePlatform, SocialSourceType } from '@genfeedai/contracts';
import { describe, expect, it, vi } from 'vitest';

vi.unmock('@genfeedai/prisma');

const SCOPE = { brandId: 'brand-1', organizationId: 'org-1' };
const MEMBER = { ...SCOPE, userId: 'user-1' };
const ACCOUNT = {
  displayName: 'OpenAI',
  handle: 'openai',
  id: 'source-1',
  platform: SocialSourcePlatform.TWITTER,
  profileUrl: 'https://x.com/openai',
  userId: 'user-1',
};
const LIST = {
  ...ACCOUNT,
  handle: '1234567890',
  profileUrl: 'https://x.com/i/lists/1234567890',
  sourceType: SocialSourceType.LIST,
};
const SEARCH = {
  ...ACCOUNT,
  handle: 'ai video',
  platform: SocialSourcePlatform.THREADS,
  profileUrl: 'https://www.threads.net/search?q=ai%20video',
  sourceType: SocialSourceType.SEARCH,
};
const TIMELINE = { ...ACCOUNT, sourceType: SocialSourceType.TIMELINE };
const query = (overrides: Partial<SocialSourcesQueryDto> = {}) =>
  tenantReadQuery(SocialSourcesQueryDto, overrides);
const ids = (rows: readonly { id: string }[]) => rows.map(({ id }) => id);

/** Sources that nobody of brand 1 may see or change. */
const OUT_OF_REACH: [string, Row][] = [
  ['another brand', { brandId: 'brand-2' }],
  ['another organization', { organizationId: 'org-2' }],
  ['a removed source', { isDeleted: true }],
];

describe('following a source', () => {
  it('stores one spelling of an account, with a link to it', async () => {
    const world = createSocialSourcesWorld();
    const source = await world.sources.createScoped(
      { handle: '@OpenAI', platform: SocialSourcePlatform.TWITTER },
      MEMBER,
    );

    expect(world.table('socialSource')).toHaveLength(1);
    expect(source).toMatchObject({
      brandId: 'brand-1',
      credentialId: null,
      displayName: null,
      handle: 'openai',
      isActive: true,
      metadata: {},
      organizationId: 'org-1',
      platform: 'twitter',
      profileUrl: 'https://x.com/openai',
      sourceType: 'account',
      userId: 'user-1',
    });
  });

  it('keeps the details that came with it', async () => {
    const world = createSocialSourcesWorld();
    const details = {
      avatarUrl: 'https://cdn.example.com/a.png',
      bio: 'Bio',
      credentialId: 'credential-1',
      displayName: 'Somebody',
      externalId: '42',
      followersCount: 7,
      isActive: false,
      profileUrl: 'https://www.instagram.com/somebody/',
    };

    expect(
      await world.sources.createScoped(
        {
          ...details,
          handle: 'somebody',
          platform: SocialSourcePlatform.INSTAGRAM,
        },
        MEMBER,
      ),
    ).toMatchObject(details);
  });

  it('follows a pasted list link as a list, not as an account', async () => {
    const world = createSocialSourcesWorld();

    expect(
      await world.sources.createScoped(
        { handle: LIST.profileUrl, platform: SocialSourcePlatform.TWITTER },
        MEMBER,
      ),
    ).toMatchObject({
      handle: '1234567890',
      profileUrl: LIST.profileUrl,
      sourceType: 'list',
    });
  });

  it('follows a phrase as a search, named after the phrase', async () => {
    const world = createSocialSourcesWorld();

    expect(
      await world.sources.createScoped(
        {
          displayName: 'Somebody',
          handle: '  AI   Video ',
          platform: SocialSourcePlatform.THREADS,
          profileUrl: 'https://www.threads.com/@somebody',
        },
        MEMBER,
      ),
    ).toMatchObject({
      displayName: 'ai video',
      handle: 'ai video',
      profileUrl: SEARCH.profileUrl,
      sourceType: 'search',
    });
  });

  it.each([
    [
      'a connected timeline',
      { sourceType: SocialSourceType.TIMELINE },
      'managed through Following',
    ],
    [
      'a link to another site',
      { handle: 'https://example.com/openai' },
      'Profile URL must use x.com or twitter.com',
    ],
    [
      'a link to one post',
      { handle: 'https://x.com/openai/status/1234567890' },
      'points to a specific post',
    ],
  ])('refuses %s', async (_case, dto, message) => {
    const world = createSocialSourcesWorld();

    await expect(
      world.sources.createScoped(
        { handle: 'openai', platform: SocialSourcePlatform.TWITTER, ...dto },
        MEMBER,
      ),
    ).rejects.toThrow(message);
    expect(world.table('socialSource')).toEqual([]);
  });

  it.each([
    ['of another organization', { organizationId: 'org-2' }],
    ['that was removed', { isDeleted: true }],
  ])('refuses a brand %s', async (_case, brand) => {
    const world = createSocialSourcesWorld();
    Object.assign(world.table('brand')[0], brand);

    await expect(
      world.sources.createScoped(
        { handle: 'openai', platform: SocialSourcePlatform.TWITTER },
        MEMBER,
      ),
    ).rejects.toThrow('Brand is not available in this organization');
    expect(world.table('socialSource')).toEqual([]);
  });

  it.each([
    ['of another brand', { brandId: 'brand-2' }],
    ['of another organization', { organizationId: 'org-2' }],
    ['for another platform', { platform: 'TWITTER' }],
    ['that was removed', { isDeleted: true }],
  ])('refuses a login %s', async (_case, credential) => {
    const world = createSocialSourcesWorld();
    Object.assign(world.credential, credential);

    await expect(
      world.sources.createScoped(
        {
          credentialId: 'credential-1',
          handle: 'openai',
          platform: SocialSourcePlatform.INSTAGRAM,
        },
        MEMBER,
      ),
    ).rejects.toThrow(
      'Credential is not available for this brand and platform',
    );
    expect(world.table('socialSource')).toEqual([]);
  });
});

describe('changing a source', () => {
  it('changes only what was asked', async () => {
    const world = createSocialSourcesWorld();
    const source = world.store('socialSource', ACCOUNT);
    const before = structuredClone(source);
    const changes = {
      avatarUrl: 'https://cdn.example.com/b.png',
      bio: 'New bio',
      displayName: 'New name',
      externalId: '43',
      followersCount: 8,
      isActive: false,
    };
    await world.sources.updateScoped('source-1', changes, SCOPE);

    expect(source).toEqual({
      ...before,
      ...changes,
      updatedAt: expect.any(Date),
    });
  });

  it.each([
    [
      'platform',
      { platform: SocialSourcePlatform.TIKTOK },
      { platform: 'tiktok', profileUrl: 'https://www.tiktok.com/@openai' },
    ],
    [
      'handle',
      { handle: '@Genfeed' },
      { handle: 'genfeed', profileUrl: 'https://x.com/genfeed' },
    ],
    [
      'handle and link',
      { handle: 'genfeed', profileUrl: 'https://x.com/other' },
      { handle: 'genfeed', profileUrl: 'https://x.com/other' },
    ],
  ])('keeps the link in step with a new %s', async (_what, dto, expected) => {
    const world = createSocialSourcesWorld();
    const source = world.store('socialSource', ACCOUNT);
    await world.sources.updateScoped('source-1', dto, SCOPE);

    expect(source).toMatchObject(expected);
  });

  it('takes only a login of the platform the source is on', async () => {
    const world = createSocialSourcesWorld();
    const source = world.store('socialSource', {
      ...ACCOUNT,
      platform: SocialSourcePlatform.INSTAGRAM,
    });
    await world.sources.updateScoped(
      'source-1',
      { credentialId: 'credential-1' },
      SCOPE,
    );
    expect(source.credentialId).toBe('credential-1');

    world.store('credential', {
      id: 'credential-2',
      organizationId: 'org-2',
      platform: 'INSTAGRAM',
    });
    await expect(
      world.sources.updateScoped(
        'source-1',
        { credentialId: 'credential-2' },
        SCOPE,
      ),
    ).rejects.toThrow('Credential is not available');
    expect(source.credentialId).toBe('credential-1');

    // The login it already has does not fit the new platform.
    await expect(
      world.sources.updateScoped(
        'source-1',
        { platform: SocialSourcePlatform.TWITTER },
        SCOPE,
      ),
    ).rejects.toThrow('Credential is not available');
    expect(source.platform).toBe('instagram');
  });

  it.each([
    ['a list', LIST, { handle: 'genfeed' }],
    ['a list', LIST, { sourceType: SocialSourceType.ACCOUNT }],
    ['a list', LIST, { platform: SocialSourcePlatform.TIKTOK }],
    ['a list', LIST, { profileUrl: 'https://x.com/i/lists/1' }],
    ['a search', SEARCH, { handle: 'other words' }],
    ['a search', SEARCH, { sourceType: SocialSourceType.ACCOUNT }],
    ['an account', ACCOUNT, { sourceType: SocialSourceType.LIST }],
    ['an account', ACCOUNT, { sourceType: SocialSourceType.SEARCH }],
    ['an account', ACCOUNT, { platform: SocialSourcePlatform.THREADS }],
  ])('does not turn %s into another source', async (_kind, stored, dto) => {
    const world = createSocialSourcesWorld();
    const source = world.store('socialSource', stored);
    const before = structuredClone(source);

    await expect(
      world.sources.updateScoped('source-1', dto, SCOPE),
    ).rejects.toThrow('cannot become another source');
    expect(source).toEqual(before);
  });

  it.each([
    ['list', LIST],
    ['search', SEARCH],
  ])('still pauses a %s', async (_kind, stored) => {
    const world = createSocialSourcesWorld();
    const source = world.store('socialSource', stored);
    await world.sources.updateScoped('source-1', { isActive: false }, SCOPE);

    expect(source).toMatchObject({ ...stored, isActive: false });
  });

  it.each([
    ['a connected timeline', TIMELINE, { isActive: false }],
    [
      'an account into a timeline',
      ACCOUNT,
      { sourceType: SocialSourceType.TIMELINE },
    ],
  ])('does not change %s', async (_case, stored, dto) => {
    const world = createSocialSourcesWorld();
    const source = world.store('socialSource', stored);
    const before = structuredClone(source);

    await expect(
      world.sources.updateScoped('source-1', dto, SCOPE),
    ).rejects.toThrow('managed through Following');
    expect(source).toEqual(before);
  });

  it('removes a source, and leaves a connected timeline', async () => {
    const world = createSocialSourcesWorld();
    const source = world.store('socialSource', ACCOUNT);
    const timeline = world.store('socialSource', { ...TIMELINE, id: 'own' });
    await world.sources.removeScoped('source-1', SCOPE);

    expect(source).toMatchObject({ isActive: false, isDeleted: true });
    await expect(world.sources.removeScoped('own', SCOPE)).rejects.toThrow(
      'Disconnect the account',
    );
    expect(timeline).toMatchObject({ isActive: true, isDeleted: false });
  });

  it.each(OUT_OF_REACH)('finds nothing for %s', async (_case, stored) => {
    const world = createSocialSourcesWorld();
    const source = world.store('socialSource', { ...ACCOUNT, ...stored });
    const before = structuredClone(source);
    const refusal = { response: { detail: 'Social source not found' } };

    await expect(
      world.sources.findOneScoped('source-1', SCOPE),
    ).rejects.toMatchObject(refusal);
    await expect(
      world.sources.updateScoped('source-1', { isActive: false }, SCOPE),
    ).rejects.toMatchObject(refusal);
    await expect(
      world.sources.removeScoped('source-1', SCOPE),
    ).rejects.toMatchObject(refusal);
    expect(source).toEqual(before);
  });
});

describe('listing sources', () => {
  function createList() {
    const world = createSocialSourcesWorld();
    const rows: Row[] = [
      { displayName: 'Alpha Lab', handle: 'first' },
      { handle: 'second', isActive: false },
      { handle: 'alphabet', platform: SocialSourcePlatform.TIKTOK },
      { handle: 'listed', sourceType: SocialSourceType.LIST },
    ];
    for (const [index, row] of rows.entries())
      world.store('socialSource', {
        ...ACCOUNT,
        displayName: null,
        ...row,
        createdAt: new Date(Date.UTC(2026, 0, index + 1)),
        id: row.handle,
      });
    for (const [name, row] of OUT_OF_REACH)
      world.store('socialSource', { ...ACCOUNT, ...row, id: name });
    return world;
  }

  it.each([
    [{}, ['listed', 'alphabet', 'second', 'first']],
    [{ isActive: false }, ['second']],
    [{ platform: SocialSourcePlatform.TIKTOK }, ['alphabet']],
    [{ sourceType: SocialSourceType.LIST }, ['listed']],
    [{ search: ' ALPHA ' }, ['alphabet', 'first']],
  ])('shows the brand its own, newest first, for %j', async (filter, found) => {
    const result = await createList().sources.findAllScoped(
      SCOPE,
      query(filter),
    );

    expect(ids(result.docs)).toEqual(found);
    expect(result).toMatchObject({ page: 1, pages: 1, total: found.length });
  });

  it('gives one page at a time', async () => {
    const result = await createList().sources.findAllScoped(
      SCOPE,
      query({ limit: 3, page: 2 }),
    );

    expect(ids(result.docs)).toEqual(['first']);
    expect(result).toMatchObject({ limit: 3, page: 2, pages: 2, total: 4 });
  });
});

describe('the feed', () => {
  function createFeed() {
    const world = createSocialSourcesWorld();
    const syncedAt = (day: number) => new Date(Date.UTC(2026, 0, day));
    const sources: Row[] = [
      { handle: 'followed', lastSyncedAt: syncedAt(3) },
      { handle: 'paused', isActive: false, lastSyncedAt: syncedAt(2) },
      { handle: 'mine', sourceType: SocialSourceType.OWN_ACCOUNT },
    ];
    sources.forEach((row, index) => {
      world.store('socialSource', { ...ACCOUNT, ...row, id: row.handle });
      world.store('sourcePost', {
        externalId: `${index}`,
        id: `${row.handle} post`,
        platform: SocialSourcePlatform.TWITTER,
        publishedAt: syncedAt(index + 1),
        sourceId: row.handle,
        text: `By ${row.handle}`,
      });
    });
    return world;
  }

  it("shows what others posted, not the brand's own posts", async () => {
    const feed = await createFeed().sources.getFeed(SCOPE, query());

    expect(ids(feed.posts)).toEqual(['paused post', 'followed post']);
    expect(ids(feed.sources).sort()).toEqual(['followed', 'mine', 'paused']);
    expect(feed.summary).toEqual({
      activeSources: 2,
      lastSyncedAt: '2026-01-03T00:00:00.000Z',
      totalPosts: 2,
      totalSources: 3,
    });
  });

  it.each([
    [{ sourceId: 'followed' }, ['followed post']],
    [{ search: 'by PAUSED' }, ['paused post']],
    [{ platform: SocialSourcePlatform.TIKTOK }, []],
    [{ postsLimit: 1 }, ['paused post']],
    [{ page: 2, postsLimit: 1 }, ['followed post']],
  ])('narrows the posts to %j', async (filter, found) => {
    const feed = await createFeed().sources.getFeed(SCOPE, query(filter));

    expect(ids(feed.posts)).toEqual(found);
    // Turning the page of posts does not turn that of the sources.
    expect(feed.sources.length > 0).toBe(feed.summary.totalSources > 0);
  });

  it('says so when nothing was ever read', async () => {
    const world = createSocialSourcesWorld();

    expect((await world.sources.getFeed(SCOPE, query())).summary).toEqual({
      activeSources: 0,
      lastSyncedAt: null,
      totalPosts: 0,
      totalSources: 0,
    });
  });
});

describe('YouTube outside the Genfeed app', () => {
  const refusal = { response: { code: 'youtube_app_only' } };

  function createYoutube() {
    const world = createSocialSourcesWorld();
    world.store('socialSource', { ...ACCOUNT, id: 'x' });
    world.store('socialSource', {
      ...ACCOUNT,
      id: 'yt',
      platform: SocialSourcePlatform.YOUTUBE,
    });
    return world;
  }

  it.each(OUTSIDE_CALLERS)(
    'refuses %s to follow, read, change, remove or list a YouTube source',
    async (_name, caller) => {
      const world = createYoutube();
      const before = structuredClone(world.table('socialSource'));
      const youtube = { platform: SocialSourcePlatform.YOUTUBE };
      const calls: (() => Promise<unknown>)[] = [
        () => world.sources.createScoped({ handle: 'new', ...youtube }, MEMBER),
        () => world.sources.findOneScoped('yt', SCOPE),
        () => world.sources.updateScoped('yt', { isActive: false }, SCOPE),
        () => world.sources.updateScoped('x', youtube, SCOPE),
        () => world.sources.removeScoped('yt', SCOPE),
        () => world.sources.syncSource('yt', SCOPE),
        async () => world.sources.findAllScoped(SCOPE, query(youtube)),
      ];
      for (const work of calls)
        await expect(runWithActionOrigin(caller, work)).rejects.toMatchObject(
          refusal,
        );
      await expect(
        runWithActionOrigin(caller, () =>
          world.sources.validateSource('youtube', 'genfeed', SCOPE),
        ),
      ).rejects.toMatchObject(refusal);

      expect(world.table('socialSource')).toEqual(before);
      expect(world.reads).toEqual([]);
    },
  );

  it.each([
    ...OUTSIDE_CALLERS.map(([name, caller]) => ({
      caller,
      found: ['x'],
      name,
    })),
    ...IN_APP_CALLERS.map(([name, caller]) => ({
      caller,
      found: ['x', 'yt'],
      name,
    })),
  ])('lists and syncs $found for $name', async ({ caller, found }) => {
    const world = createYoutube();
    const { docs } = await runWithActionOrigin(caller, () =>
      world.sources.findAllScoped(SCOPE, query()),
    );
    expect(ids(docs).sort()).toEqual(found);

    const { results } = await runWithActionOrigin(caller, () =>
      world.sources.syncBrand(SCOPE),
    );
    expect(results.map(({ source }) => source.id)).toEqual(found);
  });
});
