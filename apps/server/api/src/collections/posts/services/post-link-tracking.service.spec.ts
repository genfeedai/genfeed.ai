import { runWithActionOrigin } from '@api/action-origin/action-origin.context';
import { YoutubeAppOnlyException } from '@api/action-origin/youtube-app-only.policy';
import { OUTSIDE_CALLERS } from '@api/action-origin/youtube-app-only.testing';
import { PostLinkTrackingService } from '@api/collections/posts/services/post-link-tracking.service';
import { LinkedInService } from '@api/services/integrations/linkedin/services/linkedin.service';
import { TwitterService } from '@api/services/integrations/twitter/services/twitter.service';
import { YoutubeMetadataService } from '@api/services/integrations/youtube/services/modules/youtube-metadata.service';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import type { Prisma } from '@genfeedai/prisma';
import { testId } from '@helpers/testing/test-id.helper';
import { ServiceUnavailableException } from '@nestjs/common';
import { Test } from '@nestjs/testing';

vi.mock('@genfeedai/prisma', async () => {
  const { canonicalPrismaMock } = await import(
    '@api/shared/testing/prisma-mock'
  );
  return canonicalPrismaMock();
});

const scope = {
  organizationId: testId('org'),
  userId: testId('user'),
  brandId: testId('brand'),
};
const input = { brandId: scope.brandId, url: 'https://x.com/alice/status/123' };
const credential = {
  id: testId('credential'),
  externalId: 'alice-id',
  externalHandle: 'alice',
  username: 'alice',
  isConnected: true,
};

async function fixture() {
  const rows: Array<Prisma.PostUncheckedCreateInput & { id: string }> = [];
  const tx = {
    brand: { findFirst: vi.fn().mockResolvedValue({ id: scope.brandId }) },
    credential: { findMany: vi.fn().mockResolvedValue([credential]) },
    post: {
      findMany: vi.fn(async (args?: { where?: Record<string, unknown> }) =>
        args?.where && 'parentId' in args.where ? [] : rows,
      ),
      create: vi.fn(
        async ({ data }: { data: Prisma.PostUncheckedCreateInput }) => {
          const row = { id: testId('post'), ...data };
          rows.push(row);
          return row;
        },
      ),
    },
    $queryRaw: vi.fn().mockResolvedValue([]),
  };
  const prisma = {
    ...tx,
    $transaction: vi.fn(
      async (callback: (value: typeof tx) => Promise<unknown>) => callback(tx),
    ),
  };
  const twitter = {
    getTweetById: vi.fn().mockResolvedValue({
      id: '123',
      authorId: 'alice-id',
      authorUsername: 'alice',
      text: 'Original post',
      createdAt: '2026-01-01T00:00:00.000Z',
      url: input.url,
    }),
  };
  const youtube = {
    isApiKeyConfigured: vi.fn().mockReturnValue(true),
    getVideoMetadataAsChannel: vi.fn().mockResolvedValue(null),
    getVideoMetadata: vi.fn().mockResolvedValue({
      id: 'abc',
      channelId: 'channel-alice',
      title: 'Original video',
      publishedAt: new Date('2026-01-01T00:00:00.000Z'),
    }),
  };
  const linkedin = {
    listPublishVerificationPage: vi
      .fn()
      .mockResolvedValue({ items: [], nextCursor: null }),
  };
  const module = await Test.createTestingModule({
    providers: [
      PostLinkTrackingService,
      { provide: LinkedInService, useValue: linkedin },
      { provide: PrismaService, useValue: prisma },
      { provide: TwitterService, useValue: twitter },
      { provide: YoutubeMetadataService, useValue: youtube },
    ],
  }).compile();
  return {
    linkedin,
    service: module.get(PostLinkTrackingService),
    prisma,
    tx,
    twitter,
    youtube,
  };
}

describe('post link import', () => {
  it('tracks a member URN only after the scoped account confirms authorship', async () => {
    const f = await fixture();
    f.linkedin.listPublishVerificationPage.mockResolvedValue({
      items: [
        {
          id: 'urn:li:share:123',
          text: 'My post',
          createdAt: new Date('2026-01-01'),
          isReply: false,
        },
      ],
    });
    const result = await f.service.trackLink(
      { ...input, url: 'https://linkedin.com/feed/update/urn:li:share:123' },
      scope,
    );
    expect(result).toMatchObject({
      analyticsAvailability: 'eligible',
      credentialId: credential.id,
    });
    expect(f.tx.credential.findMany.mock.calls[0][0].where).toMatchObject({
      organizationId: scope.organizationId,
      brandId: scope.brandId,
      grantedScopes: { has: 'r_member_postAnalytics' },
    });
  });
  it('links an owned X post, preserves import provenance, schedules analytics and replays idempotently', async () => {
    const f = await fixture();
    expect(await f.service.trackLink(input, scope)).toMatchObject({
      created: true,
      credentialId: credential.id,
      analyticsAvailability: 'eligible',
      source: 'extension',
    });
    expect(f.tx.post.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        isAnalyticsEnabled: true,
        analyticsNextCollectAt: expect.any(Date),
        description: 'Original post',
        targetSettings: expect.objectContaining({
          extensionCapture: expect.objectContaining({
            origin: 'link',
            version: 1,
          }),
        }),
      }),
    });
    expect(await f.service.trackLink(input, scope)).toMatchObject({
      created: false,
      postId: testId('post'),
    });
    expect(f.tx.post.create).toHaveBeenCalledTimes(1);
    expect(f.tx.post.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          organizationId: scope.organizationId,
          brandId: scope.brandId,
          isDeleted: false,
        }),
      }),
    );
  });
  it('records where an X reply sits in its conversation, as the provider reports it', async () => {
    const f = await fixture();
    f.twitter.getTweetById.mockResolvedValue({
      id: '123',
      authorId: 'alice-id',
      authorUsername: 'alice',
      conversationId: '100',
      repliedToAuthorId: 'alice-id',
      repliedToId: '122',
      text: 'Reply in a thread',
      createdAt: '2026-01-01T00:00:00.000Z',
      url: input.url,
    });
    Object.assign(f.tx.post, {
      aggregate: vi.fn().mockResolvedValue({ _max: { order: 0 } }),
      findFirst: vi.fn().mockResolvedValue({ id: 'root', parentId: null }),
      update: vi.fn(),
    });
    await f.service.trackLink(input, scope);
    expect(f.tx.post.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        parentId: 'root',
        targetSettings: expect.objectContaining({
          extensionCapture: expect.objectContaining({
            thread: {
              conversationExternalId: '100',
              repliedToAuthorId: 'alice-id',
              repliedToExternalId: '122',
            },
          }),
        }),
      }),
    });
  });
  it('falls back from a failed brand credential read to the app client', async () => {
    const f = await fixture();
    f.twitter.getTweetById.mockRejectedValueOnce(new Error('expired token'));
    const tracked = await f.service.trackLink(input, scope);
    expect(tracked).toMatchObject({ credentialId: credential.id });
    expect(tracked.analyticsAvailability).toBe('eligible');
    expect(f.twitter.getTweetById).toHaveBeenNthCalledWith(1, '123', {
      organizationId: scope.organizationId,
      brandId: scope.brandId,
      credentialId: credential.id,
    });
    expect(f.twitter.getTweetById).toHaveBeenNthCalledWith(2, '123');
  });
  it('uses the app client without an available credential', async () => {
    const f = await fixture();
    f.tx.credential.findMany.mockResolvedValue([]);
    expect(await f.service.trackLink(input, scope)).toMatchObject({
      credentialId: null,
      analyticsAvailability: 'missing-credential',
    });
    expect(f.twitter.getTweetById).toHaveBeenCalledWith('123');
  });
  it('does not guess between ambiguous matching credentials', async () => {
    const f = await fixture();
    f.tx.credential.findMany.mockResolvedValue([
      credential,
      { ...credential, id: testId('credential-2') },
    ]);
    expect(await f.service.trackLink(input, scope)).toMatchObject({
      credentialId: null,
      analyticsAvailability: 'missing-credential',
    });
  });
  it('does not attach a different author to the connected account', async () => {
    const f = await fixture();
    f.tx.credential.findMany.mockResolvedValue([
      { ...credential, externalId: 'bob-id' },
    ]);
    expect(await f.service.trackLink(input, scope)).toMatchObject({
      credentialId: null,
      analyticsAvailability: 'missing-credential',
    });
  });
  it('reports provider failures without creating a post', async () => {
    const f = await fixture();
    f.twitter.getTweetById.mockRejectedValue(new Error('private'));
    await expect(f.service.trackLink(input, scope)).rejects.toThrow(
      "Couldn't read",
    );
    expect(f.tx.post.create).not.toHaveBeenCalled();
  });
  it('imports a YouTube video using its channel identity', async () => {
    const f = await fixture();
    f.tx.credential.findMany.mockResolvedValue([
      { ...credential, externalId: 'channel-alice' },
    ]);
    expect(
      await f.service.trackLink(
        { ...input, url: 'https://youtu.be/abc' },
        scope,
      ),
    ).toMatchObject({
      credentialId: credential.id,
      analyticsAvailability: 'eligible',
    });
    expect(f.tx.post.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ description: 'Original video' }),
    });
  });
  it.each(OUTSIDE_CALLERS)(
    'tracks no YouTube video for %s: YouTube is available only in the Genfeed app',
    async (_caller, context) => {
      const f = await fixture();
      f.tx.credential.findMany.mockResolvedValue([
        { ...credential, externalId: 'channel-alice' },
      ]);
      await expect(
        runWithActionOrigin(context, () =>
          f.service.trackLink({ ...input, url: 'https://youtu.be/abc' }, scope),
        ),
      ).rejects.toBeInstanceOf(YoutubeAppOnlyException);
      expect(f.youtube.getVideoMetadata).not.toHaveBeenCalled();
      expect(f.tx.post.create).not.toHaveBeenCalled();
    },
  );
  it.each(OUTSIDE_CALLERS)(
    'saves nothing and offers no YouTube to %s for a link on another YouTube host',
    async (_caller, context) => {
      const f = await fixture();
      const url = 'https://m.youtube.com/watch?v=abc';
      await expect(
        runWithActionOrigin(context, () =>
          f.service.trackLink({ ...input, url }, scope),
        ),
      ).rejects.toThrow('Supported platforms are X and LinkedIn');
      expect(f.tx.post.create).not.toHaveBeenCalled();
    },
  );
  it('rejects unavailable or private YouTube videos', async () => {
    const f = await fixture();
    f.youtube.getVideoMetadata.mockResolvedValue(null);
    await expect(
      f.service.trackLink({ ...input, url: 'https://youtu.be/abc' }, scope),
    ).rejects.toThrow('private');
    expect(f.tx.post.create).not.toHaveBeenCalled();
  });
  describe('YouTube without a usable API key', () => {
    const youtubeInput = { ...input, url: 'https://youtu.be/abc' };
    const ownedVideo = {
      id: 'abc',
      channelId: 'channel-alice',
      title: 'Owned unlisted video',
      publishedAt: new Date('2026-01-01T00:00:00.000Z'),
    };
    const youtubeCredential = { ...credential, externalId: 'channel-alice' };

    it('imports an owned video through the connected channel when no API key is set', async () => {
      const f = await fixture();
      f.youtube.isApiKeyConfigured.mockReturnValue(false);
      f.tx.credential.findMany.mockResolvedValue([youtubeCredential]);
      f.youtube.getVideoMetadataAsChannel.mockResolvedValue(ownedVideo);
      expect(await f.service.trackLink(youtubeInput, scope)).toMatchObject({
        created: true,
        credentialId: credential.id,
        analyticsAvailability: 'eligible',
      });
      expect(f.tx.post.create).toHaveBeenCalledWith({
        data: expect.objectContaining({ description: 'Owned unlisted video' }),
      });
      expect(f.youtube.getVideoMetadata).not.toHaveBeenCalled();
    });
    it('falls back to the connected channel when the key cannot see the video', async () => {
      const f = await fixture();
      f.youtube.getVideoMetadata.mockResolvedValue(null);
      f.tx.credential.findMany.mockResolvedValue([youtubeCredential]);
      f.youtube.getVideoMetadataAsChannel.mockResolvedValue(ownedVideo);
      expect(await f.service.trackLink(youtubeInput, scope)).toMatchObject({
        created: true,
        credentialId: credential.id,
      });
    });
    it('names the missing configuration when there is no key and no connected channel', async () => {
      const f = await fixture();
      f.youtube.isApiKeyConfigured.mockReturnValue(false);
      f.tx.credential.findMany.mockResolvedValue([]);
      const error = await f.service
        .trackLink(youtubeInput, scope)
        .catch((caught: unknown) => caught);
      expect(error).toBeInstanceOf(ServiceUnavailableException);
      expect((error as Error).message).toContain('YOUTUBE_API_KEY');
      expect((error as Error).message).toContain('connected YouTube channel');
      expect(f.tx.post.create).not.toHaveBeenCalled();
    });
    it('asks to reconnect when the connected channel cannot be refreshed', async () => {
      const f = await fixture();
      f.youtube.isApiKeyConfigured.mockReturnValue(false);
      f.tx.credential.findMany.mockResolvedValue([youtubeCredential]);
      f.youtube.getVideoMetadataAsChannel.mockRejectedValue(
        new Error('invalid_grant'),
      );
      await expect(f.service.trackLink(youtubeInput, scope)).rejects.toThrow(
        'Reconnect the YouTube channel',
      );
      expect(f.tx.post.create).not.toHaveBeenCalled();
    });
    it('reports a video that neither the key nor the channel can see as not found', async () => {
      const f = await fixture();
      f.youtube.getVideoMetadata.mockResolvedValue(null);
      f.tx.credential.findMany.mockResolvedValue([youtubeCredential]);
      await expect(f.service.trackLink(youtubeInput, scope)).rejects.toThrow(
        'private, unavailable or not found',
      );
    });
  });
  it.each([
    'https://linkedin.com/posts/alice_topic-activity-123-xyz',
    'https://linkedin.com/feed/update/urn:li:share:123',
    'https://linkedin.com/feed/update/urn:li:ugcPost:123',
    'https://linkedin.com/pulse/hello-alice',
  ])(
    'keeps LinkedIn link-only, including direct URNs and articles: %s',
    async (url) => {
      const f = await fixture();
      const result = await f.service.trackLink(
        {
          ...input,
          url,
          title: 'LinkedIn title',
          publishedAt: '2026-01-01T00:00:00.000Z',
        },
        scope,
      );
      expect(result.analyticsAvailability).toBe('api-access-required');
      expect(f.tx.post.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          isAnalyticsEnabled: false,
          description: 'LinkedIn title',
          publishedAt: new Date('2026-01-01T00:00:00.000Z'),
        }),
      });
      expect(f.twitter.getTweetById).not.toHaveBeenCalled();
      expect(f.youtube.getVideoMetadata).not.toHaveBeenCalled();
      if (url.includes('urn:li:share'))
        expect(result.externalId).toBe('urn:li:share:123');
      if (url.includes('urn:li:ugcPost'))
        expect(result.externalId).toBe('urn:li:ugcPost:123');
    },
  );
  it('derives LinkedIn date and author from the activity URL', async () => {
    const f = await fixture();
    const date = new Date('2026-02-03T04:05:06.000Z');
    const id = (BigInt(date.getTime()) << 22n).toString();
    const tracked = await f.service.trackLink(
      {
        ...input,
        url: `https://linkedin.com/posts/alice_topic-activity-${id}-xyz`,
      },
      scope,
    );
    expect(tracked).toMatchObject({ credentialId: credential.id });
    expect(f.tx.post.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        publishedAt: date,
        credentialId: credential.id,
      }),
    });
  });
  it('rejects cross-tenant and cross-brand requests before reading any provider', async () => {
    const f = await fixture();
    f.tx.brand.findFirst.mockResolvedValue(null);
    await expect(f.service.trackLink(input, scope)).rejects.toThrow(
      'unavailable',
    );
    await expect(
      f.service.trackLink(input, { ...scope, brandId: testId('other-brand') }),
    ).rejects.toThrow('brand context');
    expect(f.twitter.getTweetById).not.toHaveBeenCalled();
    expect(f.tx.post.create).not.toHaveBeenCalled();
    expect(f.tx.brand.findFirst).toHaveBeenCalledWith({
      where: {
        id: scope.brandId,
        organizationId: scope.organizationId,
        isDeleted: false,
      },
      select: { id: true },
    });
  });
});
