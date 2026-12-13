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

const context = { organizationId: 'org-1', brandId: 'brand-1', userId: 'u-1' };

function ownReel(overrides: Record<string, unknown> = {}) {
  return {
    id: 'sp-1',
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
    source: { sourceType: SocialSourceType.OWN_ACCOUNT },
    ...overrides,
  };
}

describe('SourcePostLibraryService', () => {
  const prisma = {
    sourcePost: { findFirst: vi.fn() },
    post: { findFirst: vi.fn(), update: vi.fn() },
    ingredient: { findMany: vi.fn() },
  };
  const sourceIngest = { importUrl: vi.fn() };
  const service = new SourcePostLibraryService(
    prisma as unknown as PrismaService,
    sourceIngest as unknown as AgentSourceIngestService,
  );
  const capture = vi.mocked(recordExternalPublicationWrite);

  beforeEach(() => {
    vi.clearAllMocks();
    prisma.sourcePost.findFirst.mockResolvedValue(ownReel());
    sourceIngest.importUrl.mockImplementation(
      async (input: { ingredientId: string }) => ({
        ingredientId: input.ingredientId,
      }),
    );
    capture.mockResolvedValue({ postId: 'post-1', created: true } as Awaited<
      ReturnType<typeof recordExternalPublicationWrite>
    >);
    prisma.post.findFirst.mockResolvedValue({ id: 'post-1' });
    prisma.ingredient.findMany.mockResolvedValue([
      { category: IngredientCategory.VIDEO },
      { category: IngredientCategory.IMAGE },
    ]);
  });

  it('copies own-account media into the Library and records a provider-read post', async () => {
    const result = await service.saveAsPost('sp-1', context);

    expect(prisma.sourcePost.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          organizationId: 'org-1',
          isDeleted: false,
          brandId: 'brand-1',
          id: 'sp-1',
        }),
      }),
    );
    expect(sourceIngest.importUrl).toHaveBeenCalledTimes(2);
    expect(
      sourceIngest.importUrl.mock.calls.map(([input]) => input.url),
    ).toEqual([
      'https://cdn.example.com/reel.mp4',
      'https://cdn.example.com/cover.jpg',
    ]);
    expect(capture).toHaveBeenCalledWith(
      prisma,
      expect.objectContaining({
        brandId: 'brand-1',
        platform: 'instagram',
        url: 'https://www.instagram.com/reel/abc/',
        externalId: '1789',
        description: 'Behind the scenes of our launch',
        publicationDate: '2026-12-01T10:00:00.000Z',
        author: { externalId: 'ig-42', handle: 'brand' },
      }),
      context,
      { origin: 'source-post' },
    );
    expect(prisma.post.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          id: 'post-1',
          organizationId: 'org-1',
        }),
        data: expect.objectContaining({ category: PostCategory.VIDEO }),
      }),
    );
    expect(result).toEqual({
      postId: 'post-1',
      ingredientIds: sourceIngest.importUrl.mock.calls.map(
        ([input]) => input.ingredientId,
      ),
      isCreated: true,
    });
  });

  it('reuses the same Library ids when the post is saved again', async () => {
    await service.saveAsPost('sp-1', context);
    const first = sourceIngest.importUrl.mock.calls.map(
      ([input]) => input.ingredientId,
    );
    sourceIngest.importUrl.mockClear();
    await service.saveAsPost('sp-1', context);
    const second = sourceIngest.importUrl.mock.calls.map(
      ([input]) => input.ingredientId,
    );

    expect(second).toEqual(first);
    expect(new Set(first).size).toBe(2);
  });

  it('keeps the media a post already has', async () => {
    prisma.post.findFirst.mockResolvedValue(null);

    await service.saveAsPost('sp-1', context);

    expect(prisma.post.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ ingredientLinks: { none: {} } }),
      }),
    );
    expect(prisma.post.update).not.toHaveBeenCalled();
  });

  it('refuses posts from accounts the brand does not own', async () => {
    prisma.sourcePost.findFirst.mockResolvedValue(
      ownReel({ source: { sourceType: SocialSourceType.ACCOUNT } }),
    );

    await expect(service.saveAsPost('sp-1', context)).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(sourceIngest.importUrl).not.toHaveBeenCalled();
    expect(capture).not.toHaveBeenCalled();
  });

  it('refuses TikTok posts, whose video file is not shared', async () => {
    prisma.sourcePost.findFirst.mockResolvedValue(
      ownReel({ platform: 'tiktok' }),
    );

    await expect(service.saveAsPost('sp-1', context)).rejects.toThrow(
      /TikTok doesn't share the video file/,
    );
    expect(sourceIngest.importUrl).not.toHaveBeenCalled();
  });

  it('reports a missing source post as not found', async () => {
    prisma.sourcePost.findFirst.mockResolvedValue(null);

    await expect(service.saveAsPost('sp-1', context)).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('asks to retry while a video is still being copied', async () => {
    sourceIngest.importUrl.mockRejectedValue(
      new AgentSourceImportPendingError('pending'),
    );

    await expect(service.saveAsPost('sp-1', context)).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
    expect(capture).not.toHaveBeenCalled();
  });

  it('explains expired media links', async () => {
    sourceIngest.importUrl.mockRejectedValue(
      new BadRequestException('bad type'),
    );

    await expect(service.saveAsPost('sp-1', context)).rejects.toThrow(
      /links may have expired/,
    );
  });
});
