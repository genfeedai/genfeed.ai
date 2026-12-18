import type { AuthenticatedUser } from '@api/auth/interfaces/authenticated-user.interface';
import type { ApiKeysService } from '@api/collections/api-keys/services/api-keys.service';
import type { BrandsService } from '@api/collections/brands/services/brands.service';
import type { MembersService } from '@api/collections/members/services/members.service';
import type { CreateNewsDraftDto } from '@api/collections/news-radar/dto/create-news-draft.dto';
import { NewsDraftService } from '@api/collections/news-radar/services/news-draft.service';
import type { PostsService } from '@api/collections/posts/services/posts.service';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import type { IAgentGenerationGateway } from '@api/services/agent-orchestrator/gateway/agent-generation-gateway.interface';
import type { CacheService } from '@api/services/cache/cache.service';
import type { TurboRunService } from '@api/services/turbo-run/turbo-run.service';
import { Platform } from '@genfeedai/contracts';
import { asConfigService } from '@libs/config/config.mock';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const REQUEST_KEY = '5f0d2c1e-3a51-4f7e-9a55-0f8b3b6c0d11';
const DRAFT_KEY = (kind: string) =>
  `news-draft:${kind}:org-1:brand-1:${REQUEST_KEY}`;
const dto: CreateNewsDraftDto = {
  brandId: 'brand-1',
  requestKey: REQUEST_KEY,
  title: 'Coffee prices fall',
  url: 'https://example.com/coffee',
};
const user = {
  brandId: 'brand-1',
  id: 'user-1',
  organizationId: 'org-1',
} as unknown as AuthenticatedUser;

const BRANDS = [
  { id: 'brand-1', organizationId: 'org-1' },
  { id: 'brand-9', organizationId: 'org-9' },
];

/** Holds values like the real cache, so a retry sees what the first call kept. */
function memoryCache() {
  const values = new Map<string, unknown>();
  return {
    acquireLock: vi.fn(async () => true),
    get: vi.fn(async (key: string) => values.get(key) ?? null),
    releaseLock: vi.fn(async () => undefined),
    set: vi.fn(async (key: string, value: unknown) => {
      values.set(key, value);
      return true;
    }),
  };
}

describe('NewsDraftService', () => {
  const gateway = { generateArticle: vi.fn(), generateImage: vi.fn() };
  const posts = { create: vi.fn() };
  const findPost = vi.fn();
  const turboRuns = { createManualReviewTurboRun: vi.fn() };
  const brands = { findOne: vi.fn() };
  let service: NewsDraftService;

  beforeEach(() => {
    vi.resetAllMocks();
    brands.findOne.mockImplementation(
      async (where: { id: string; organizationId: string }) =>
        BRANDS.find(
          (brand) =>
            brand.id === where.id &&
            brand.organizationId === where.organizationId,
        ) ?? null,
    );
    turboRuns.createManualReviewTurboRun.mockResolvedValue({ id: 'run-1' });
    gateway.generateImage.mockResolvedValue({
      data: { attributes: { status: 'processing' }, id: 'image-1' },
    });
    gateway.generateArticle.mockResolvedValue({
      data: [
        {
          attributes: { content: '<p>Body</p>', label: 'Our view' },
          id: 'article-1',
        },
      ],
    });
    posts.create.mockResolvedValue({ id: 'post-1' });
    service = new NewsDraftService(
      {} as ApiKeysService,
      brands as unknown as BrandsService,
      memoryCache() as unknown as CacheService,
      asConfigService({
        ingredientsEndpoint: 'https://cdn.example/ingredients',
      }),
      gateway as unknown as IAgentGenerationGateway,
      {} as MembersService,
      posts as unknown as PostsService,
      asPrismaService({ post: { findFirst: findPost } }),
      turboRuns as unknown as TurboRunService,
    );
  });

  const queued = () =>
    turboRuns.createManualReviewTurboRun.mock.calls[0]?.[0].items[0];

  describe('queuePost', () => {
    const post = {
      description: 'Our take',
      label: null,
      platform: 'twitter',
      promptUsed: 'prompt',
      reviewTurboRunId: null,
    };

    it('puts the written draft in the review queue', async () => {
      findPost.mockResolvedValue(post);

      await expect(service.queuePost(dto, user, 'post-1')).resolves.toEqual({
        kind: 'post',
        postId: 'post-1',
        turboRunId: 'run-1',
      });
      expect(findPost.mock.calls[0]?.[0].where).toMatchObject({
        brandId: 'brand-1',
        id: 'post-1',
        isDeleted: false,
        organizationId: 'org-1',
      });
      expect(queued()).toMatchObject({
        caption: 'Our take',
        format: 'post',
        label: dto.title,
        opportunitySourceUrl: dto.url,
        opportunityTopic: dto.title,
        platform: Platform.TWITTER,
        postId: 'post-1',
        sourceActionId: REQUEST_KEY,
        sourceWorkflowName: 'News radar',
      });
    });

    it('does not queue a draft that already waits for approval', async () => {
      findPost.mockResolvedValue({ ...post, reviewTurboRunId: 'run-0' });

      await expect(
        service.queuePost(dto, user, 'post-1'),
      ).resolves.toMatchObject({ turboRunId: 'run-0' });
      expect(turboRuns.createManualReviewTurboRun).not.toHaveBeenCalled();
    });

    it('refuses a draft the organization does not own', async () => {
      findPost.mockResolvedValue(null);
      await expect(
        service.queuePost(dto, user, 'post-1'),
      ).rejects.toBeInstanceOf(NotFoundException);
    });
  });

  describe('draftImage', () => {
    it('queues the image while it renders', async () => {
      findPost
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({ id: 'post-1', reviewTurboRunId: 'run-1' });

      await expect(service.draftImage(dto, user)).resolves.toEqual({
        kind: 'image',
        postId: 'post-1',
        turboRunId: 'run-1',
      });
      expect(gateway.generateImage.mock.calls[0]?.[0].principal).toEqual({
        brandId: 'brand-1',
        organizationId: 'org-1',
        userId: 'user-1',
      });
      expect(queued()).toMatchObject({
        format: 'image',
        ingredientId: 'image-1',
        mediaUrl: 'https://cdn.example/ingredients/images/image-1',
        opportunitySourceUrl: dto.url,
        targetIdempotencyKey: DRAFT_KEY('image'),
      });
    });

    it('finishes a failed hand-off without paying for another image', async () => {
      findPost.mockResolvedValue(null);
      turboRuns.createManualReviewTurboRun.mockRejectedValueOnce(
        new Error('queue down'),
      );
      await expect(service.draftImage(dto, user)).rejects.toThrow('queue down');

      findPost
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({ id: 'post-1', reviewTurboRunId: 'run-1' });
      await expect(service.draftImage(dto, user)).resolves.toMatchObject({
        postId: 'post-1',
      });
      expect(gateway.generateImage).toHaveBeenCalledTimes(1);
    });
  });

  describe('draftArticle', () => {
    it('saves an unpublished X article and queues it', async () => {
      findPost
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({ id: 'post-1', reviewTurboRunId: 'run-1' });

      await expect(service.draftArticle(dto, user)).resolves.toEqual({
        kind: 'article',
        postId: 'post-1',
        turboRunId: 'run-1',
      });
      expect(posts.create.mock.calls[0]?.[0]).toMatchObject({
        brandId: 'brand-1',
        description: '<p>Body</p>',
        entityArticleId: 'article-1',
        label: 'Our view',
        organizationId: 'org-1',
        targetExecutionState: 'draft',
        targetIdempotencyKey: DRAFT_KEY('article'),
      });
      expect(queued()).toMatchObject({
        format: 'article',
        opportunitySourceUrl: dto.url,
        postId: 'post-1',
      });
    });

    it('returns the same draft for a repeated click', async () => {
      findPost.mockResolvedValue({ id: 'post-1', reviewTurboRunId: 'run-1' });

      await expect(service.draftArticle(dto, user)).resolves.toMatchObject({
        postId: 'post-1',
      });
      expect(gateway.generateArticle).not.toHaveBeenCalled();
      expect(posts.create).not.toHaveBeenCalled();
    });

    it('saves nothing when the article comes back empty', async () => {
      findPost.mockResolvedValue(null);
      gateway.generateArticle.mockResolvedValue({ data: [] });

      await expect(service.draftArticle(dto, user)).rejects.toThrow(
        'came back empty',
      );
      expect(posts.create).not.toHaveBeenCalled();
    });
  });

  describe('a brand of another organization', () => {
    const foreign = { ...dto, brandId: 'brand-9' };

    it.each(['draftImage', 'draftArticle'] as const)(
      'is refused by %s before anything is generated or stored',
      async (draft) => {
        await expect(service[draft](foreign, user)).rejects.toBeInstanceOf(
          NotFoundException,
        );
        expect(gateway.generateImage).not.toHaveBeenCalled();
        expect(gateway.generateArticle).not.toHaveBeenCalled();
        expect(posts.create).not.toHaveBeenCalled();
        expect(turboRuns.createManualReviewTurboRun).not.toHaveBeenCalled();
      },
    );

    it('queues no post draft', async () => {
      findPost.mockImplementation(
        async ({ where }: { where: { brandId: string } }) =>
          where.brandId === 'brand-1' ? { reviewTurboRunId: null } : null,
      );
      await expect(
        service.queuePost(foreign, user, 'post-1'),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(turboRuns.createManualReviewTurboRun).not.toHaveBeenCalled();
    });
  });
});
