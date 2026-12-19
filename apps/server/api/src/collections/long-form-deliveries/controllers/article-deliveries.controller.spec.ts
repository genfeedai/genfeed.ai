import type { AuthenticatedUser } from '@api/auth/interfaces/authenticated-user.interface';
import type { BrandAccessService } from '@api/authorization/brand-access/brand-access.service';
import type { ArticlesService } from '@api/collections/articles/services/articles.service';
import { ArticleDeliveriesController } from '@api/collections/long-form-deliveries/controllers/article-deliveries.controller';
import { CreateArticleDeliveryDto } from '@api/collections/long-form-deliveries/dto/create-article-delivery.dto';
import { LongFormDeliveriesService } from '@api/collections/long-form-deliveries/services/long-form-deliveries.service';
import type { NewslettersService } from '@api/collections/newsletters/services/newsletters.service';
import type { PostGroupPersistenceService } from '@api/collections/post-groups/services/post-group-persistence.service';
import type { PostGroupsService } from '@api/collections/post-groups/services/post-groups.service';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import { ValidationPipe } from '@api/helpers/pipes/validation.pipe';
import { ApiKeyScope, ReleaseStatus } from '@genfeedai/contracts';
import { testId } from '@helpers/testing/test-id.helper';
import { asConfigService } from '@libs/config/config.mock';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import type { Request } from 'express';

const ACTIVE_BRAND = testId('active-brand');
const OTHER_BRAND = testId('other-brand');
const CREDENTIAL = testId('credential');
const ARTICLE = testId('article');

const request = {
  get: () => 'api.genfeed.ai',
  originalUrl: `/articles/${ARTICLE}/deliveries`,
  protocol: 'https',
  query: {},
} as unknown as Request;

const user = {
  brandId: ACTIVE_BRAND,
  id: 'user-1',
  organizationId: 'org-1',
  userId: 'user-1',
} as unknown as AuthenticatedUser;

describe('ArticleDeliveriesController', () => {
  /** Brand and title of every release the request created. */
  let releases: Array<{ brandId: string; title: string }>;
  let controller: ArticleDeliveriesController;

  /** Sends a raw request body through the pipe the API runs on every route. */
  async function post(body: Record<string, unknown>, caller = user) {
    const dto = (await new ValidationPipe().transform(body, {
      metatype: CreateArticleDeliveryDto,
      type: 'body',
    })) as CreateArticleDeliveryDto;
    return controller.create(request, caller, ARTICLE, dto);
  }

  beforeEach(() => {
    releases = [];
    const prisma = {
      article: {
        // The article lives in the brand that is not the active one.
        findFirst: async ({ where }: { where: { brandId: string } }) =>
          where.brandId === OTHER_BRAND
            ? {
                brandId: OTHER_BRAND,
                content: '<p>Body</p>',
                id: ARTICLE,
                label: 'Launch notes',
                status: 'DRAFT',
                updatedAt: new Date('2026-10-01T10:00:00.000Z'),
              }
            : null,
      },
      brand: {
        findFirst: async ({ where }: { where: { id: string } }) =>
          where.id === OTHER_BRAND ? { id: OTHER_BRAND } : null,
      },
      credential: {
        findFirst: async () => ({ id: CREDENTIAL, platform: 'DEVTO' }),
      },
    };
    const postGroupsService = {
      create: async (
        _organizationId: string,
        _userId: string,
        release: { brandId: string; title: string },
      ) => {
        releases.push({ brandId: release.brandId, title: release.title });
        return { id: 'release-1', status: ReleaseStatus.DRAFT };
      },
      publishNow: async () => ({
        id: 'release-1',
        status: ReleaseStatus.SCHEDULED,
      }),
    };

    controller = new ArticleDeliveriesController(
      new LongFormDeliveriesService(
        asPrismaService(prisma),
        postGroupsService as unknown as PostGroupsService,
        {} as PostGroupPersistenceService,
        { update: async () => ({}) } as unknown as ArticlesService,
        {} as NewslettersService,
        { assert: async () => undefined } as unknown as BrandAccessService,
        asConfigService({ get: () => 'https://genfeed.ai/' }),
      ),
    );
  });

  it('delivers an article of the brand the request body names', async () => {
    await post({ brandId: OTHER_BRAND, credentialId: CREDENTIAL });

    expect(releases).toEqual([{ brandId: OTHER_BRAND, title: 'Launch notes' }]);
  });

  it('refuses a named brand outside the ones the API key is limited to', async () => {
    const apiKeyCaller = {
      ...user,
      allowedBrandIds: [ACTIVE_BRAND],
      apiKeyId: 'key-1',
      isApiKey: true,
      scopes: [ApiKeyScope.POSTS_PUBLISH],
    } as unknown as AuthenticatedUser;

    await expect(
      post({ brandId: OTHER_BRAND, credentialId: CREDENTIAL }, apiKeyCaller),
    ).rejects.toThrow(NotFoundException);
    expect(releases).toEqual([]);
  });
});
