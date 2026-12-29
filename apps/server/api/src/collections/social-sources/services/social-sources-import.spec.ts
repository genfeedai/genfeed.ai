import { createSocialSourcesWorld } from '@api/collections/social-sources/services/social-sources.world.testing';
import type { CollectedSourcePost } from '@api/services/source-collector/source-collector.types';
import type { Row } from '@api/shared/testing/in-memory-tables';
import { SocialSourcePlatform, SocialSourceType } from '@genfeedai/contracts';
import {
  BadRequestException,
  HttpStatus,
  ServiceUnavailableException,
} from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';

vi.unmock('@genfeedai/prisma');

const SCOPE = { brandId: 'brand-1', organizationId: 'org-1' };
const MEMBER = { ...SCOPE, userId: 'user-1' };
const LIST_URL = 'https://x.com/i/lists/1234567890';
const URL = 'https://x.com/openai/status/123';
const POST: Partial<CollectedSourcePost> = {
  authorAvatarUrl: 'https://cdn.example.com/avatar.png',
  authorDisplayName: 'OpenAI',
  authorFollowersCount: 20,
  authorId: 'author-1',
  authorUsername: '@OpenAI',
  id: '123',
  metrics: { likes: 100 },
  platform: SocialSourcePlatform.TWITTER,
  text: 'Viral post',
};
const fail = (error: Error) => async () => {
  throw error;
};
const refusal = (status: number) =>
  Object.assign(new Error('Refused'), { status });

describe('checking a source before following it', () => {
  it('shows the account its newest posts belong to', async () => {
    const world = createSocialSourcesWorld();
    world.collect = async () => [{ ...POST, authorUsername: 'openai_hq' }];

    expect(
      await world.sources.validateSource(
        ' Twitter ',
        'https://x.com/OpenAI',
        SCOPE,
      ),
    ).toEqual({
      avatarUrl: 'https://cdn.example.com/avatar.png',
      displayName: 'OpenAI',
      externalId: 'author-1',
      followersCount: 20,
      handle: 'openai_hq',
      platform: 'twitter',
      profileUrl: 'https://x.com/openai_hq',
      valid: true,
    });
    expect(world.reads).toEqual([
      {
        context: {
          ...SCOPE,
          includeReplies: true,
          includeReposts: false,
          limit: 3,
        },
        handle: 'openai',
        kind: 'timeline',
        platform: 'twitter',
      },
    ]);
  });

  it('keeps the handle that was typed when the posts name nobody', async () => {
    const world = createSocialSourcesWorld();
    world.collect = async () => [{ ...POST, authorUsername: undefined }];

    expect(
      await world.sources.validateSource('twitter', '@Someone', SCOPE),
    ).toMatchObject({
      handle: 'someone',
      profileUrl: 'https://x.com/someone',
      valid: true,
    });
  });

  it('refuses an account without posts', async () => {
    const world = createSocialSourcesWorld();

    expect(
      await world.sources.validateSource('twitter', 'nobody', SCOPE),
    ).toEqual({
      error: 'Source not found or has no recent posts',
      valid: false,
    });
  });

  it('names a list, and reads no account for it', async () => {
    const world = createSocialSourcesWorld();

    expect(
      await world.sources.validateSource('twitter', LIST_URL, SCOPE),
    ).toEqual({
      displayName: 'Founders',
      externalId: '1234567890',
      handle: '1234567890',
      platform: 'twitter',
      profileUrl: LIST_URL,
      sourceType: 'list',
      valid: true,
    });
    world.listName = null;
    expect(
      await world.sources.validateSource('twitter', LIST_URL, SCOPE),
    ).toEqual({ error: 'List not found, or it is private', valid: false });
    expect(world.reads).toEqual([]);
  });

  it('accepts a phrase nobody used yet, once the brand can search', async () => {
    const world = createSocialSourcesWorld();

    expect(
      await world.sources.validateSource('threads', 'AI  video', SCOPE),
    ).toEqual({
      displayName: 'ai video',
      handle: 'ai video',
      platform: 'threads',
      profileUrl: 'https://www.threads.net/search?q=ai%20video',
      sourceType: 'search',
      valid: true,
    });
    expect(world.reads).toEqual([
      {
        context: { ...SCOPE, limit: 1 },
        handle: 'ai video',
        kind: 'search',
        platform: 'threads',
      },
    ]);

    world.collect = fail(new BadRequestException('Connect a Threads account'));
    expect(
      await world.sources.validateSource('threads', 'ai video', SCOPE),
    ).toEqual({ error: 'Connect a Threads account', valid: false });
  });

  it('says why a read was refused', async () => {
    const world = createSocialSourcesWorld();
    world.provider = 'apify';
    world.collect = fail(
      new ServiceUnavailableException('research_paid_access_required'),
    );

    expect(
      await world.sources.validateSource('twitter', 'openai', SCOPE),
    ).toEqual({ error: 'research_paid_access_required', valid: false });
  });

  it('reads nothing for a brand of another organization', async () => {
    const world = createSocialSourcesWorld();

    expect(
      await world.sources.validateSource('twitter', 'openai', {
        ...SCOPE,
        organizationId: 'org-2',
      }),
    ).toEqual({
      error: 'Brand is not available in this organization',
      valid: false,
    });
    expect(world.reads).toEqual([]);
  });

  it('does not take a link to one post for an account', async () => {
    const world = createSocialSourcesWorld();

    await expect(
      world.sources.validateSource(
        'tiktok',
        'https://www.tiktok.com/@user/video/7000000001',
        SCOPE,
      ),
    ).rejects.toThrow('points to a specific post');
    expect(world.reads).toEqual([]);
  });
});

describe('importing one post', () => {
  const importPost = (world: ReturnType<typeof createSocialSourcesWorld>) =>
    world.sources.importPostScoped({ url: URL }, MEMBER);

  /** A post the brand already has, from a source of the given kind. */
  function createKnown(source: Row = {}) {
    const world = createSocialSourcesWorld();
    world.collect = async () => [POST];
    const stored = world.store('socialSource', {
      handle: 'openai',
      platform: SocialSourcePlatform.TWITTER,
      sourceType: SocialSourceType.ACCOUNT,
      userId: 'user-1',
      ...source,
    });
    const post = world.store('sourcePost', {
      brandId: stored.brandId,
      externalId: '123',
      metrics: { likes: 1 },
      organizationId: stored.organizationId,
      platform: SocialSourcePlatform.TWITTER,
      sourceId: stored.id,
    });
    return { post, stored, world };
  }

  it('keeps the post under its author, in a source no sync reads', async () => {
    const world = createSocialSourcesWorld();
    world.collect = async () => [POST];
    const result = await importPost(world);

    expect(world.reads).toEqual([
      { context: SCOPE, handle: '123', kind: 'post', platform: 'twitter' },
    ]);
    const [source] = world.table('socialSource');
    expect(source).toMatchObject({
      avatarUrl: 'https://cdn.example.com/avatar.png',
      brandId: 'brand-1',
      credentialId: null,
      displayName: 'OpenAI',
      externalId: 'author-1',
      followersCount: 20,
      handle: 'openai',
      isActive: false,
      organizationId: 'org-1',
      platform: 'twitter',
      profileUrl: 'https://x.com/openai',
      sourceType: 'post',
      userId: 'user-1',
    });
    expect(world.table('sourcePost')).toMatchObject([
      {
        externalId: '123',
        metrics: { likes: 100 },
        sourceId: source.id,
        sourceUrl: URL,
        text: 'Viral post',
      },
    ]);
    expect(result).toMatchObject({
      deduplicated: false,
      post: { externalId: '123' },
      source: { id: source.id },
    });
  });

  it('keeps more posts of one author together', async () => {
    const world = createSocialSourcesWorld();
    world.collect = async () => [POST];
    await importPost(world);
    world.collect = async () => [{ ...POST, id: '124' }];
    await importPost(world);

    expect(world.table('socialSource')).toHaveLength(1);
    expect(world.table('sourcePost')).toHaveLength(2);
  });

  it.each([
    ['the link', URL, 'openai', 'https://x.com/openai'],
    ['nothing', 'https://x.com/i/status/123', 'unknown', null],
  ])(
    'names the author after %s when the post does not',
    async (_from, url, handle, profileUrl) => {
      const world = createSocialSourcesWorld();
      world.collect = async () => [{ ...POST, authorUsername: undefined }];
      await world.sources.importPostScoped({ url }, MEMBER);

      expect(world.table('socialSource')).toMatchObject([
        { handle, profileUrl },
      ]);
    },
  );

  it('refreshes a post it already has, where it is', async () => {
    const { post, stored, world } = createKnown();
    world.collect = async () => [{ ...POST, id: ' 123 ' }];

    expect(await importPost(world)).toMatchObject({
      deduplicated: true,
      post: { id: post.id },
      source: { id: stored.id },
    });
    expect(world.table('socialSource')).toHaveLength(1);
    expect(world.table('sourcePost')).toHaveLength(1);
    expect(post.metrics).toMatchObject({ likes: 100 });
  });

  it.each([
    ['only a timeline shows', { sourceType: SocialSourceType.TIMELINE }],
    ['a removed source had', { isDeleted: true }],
    ['another brand has', { brandId: 'brand-2' }],
    ['another organization has', { organizationId: 'org-2' }],
  ])('adds a post that %s', async (_case, source) => {
    const { post, stored, world } = createKnown(source);
    const before = structuredClone([post, stored]);

    expect(await importPost(world)).toMatchObject({ deduplicated: false });
    expect(world.table('socialSource')).toHaveLength(2);
    expect(world.table('sourcePost')).toHaveLength(2);
    expect([post, stored]).toEqual(before);
  });

  it.each([
    ['another name', { handle: 'genfeed' }],
    ['another brand', { brandId: 'brand-2' }],
    ['another platform', { platform: SocialSourcePlatform.TIKTOK }],
  ])('does not file it under an author of %s', async (_case, row) => {
    const world = createSocialSourcesWorld();
    world.collect = async () => [POST];
    world.store('socialSource', {
      handle: 'openai',
      platform: SocialSourcePlatform.TWITTER,
      sourceType: SocialSourceType.POST,
      ...row,
    });
    await importPost(world);

    expect(world.table('socialSource')).toHaveLength(2);
  });

  it.each([
    ['is missing', refusal(404), HttpStatus.NOT_FOUND],
    ['needs access', refusal(401), HttpStatus.FAILED_DEPENDENCY],
    ['cannot be reached', refusal(500), HttpStatus.BAD_GATEWAY],
    ['has no id', [{ ...POST, id: ' ' }], HttpStatus.NOT_FOUND],
    [
      'the plan does not cover',
      new ServiceUnavailableException('research_paid_access_required'),
      HttpStatus.SERVICE_UNAVAILABLE,
    ],
  ])('stores nothing for a post that %s', async (_case, answer, status) => {
    const world = createSocialSourcesWorld();
    world.provider = 'apify';
    world.collect = Array.isArray(answer) ? async () => answer : fail(answer);
    const error = await importPost(world).catch((caught: unknown) => caught);

    expect(error).toMatchObject({ status });
    expect(world.table('socialSource')).toEqual([]);
    expect(world.table('sourcePost')).toEqual([]);
  });

  it('tells the person what may be wrong with a missing post', async () => {
    const world = createSocialSourcesWorld();
    world.collect = fail(refusal(404));

    await expect(importPost(world)).rejects.toMatchObject({
      response: {
        detail:
          'Post could not be resolved — it may be deleted, private, or the link is wrong',
        title: 'Resource Not Found',
      },
    });
  });

  it.each([
    [
      'a profile',
      { url: 'https://x.com/openai' },
      MEMBER,
      'not a recognizable',
    ],
    [
      'a brand of another organization',
      { url: URL },
      { ...MEMBER, organizationId: 'org-2' },
      'Brand is not available in this organization',
    ],
  ])('reads nothing for %s', async (_case, dto, context, message) => {
    const world = createSocialSourcesWorld();

    await expect(world.sources.importPostScoped(dto, context)).rejects.toThrow(
      message,
    );
    expect(world.reads).toEqual([]);
  });
});
