import type { AuthenticatedUser } from '@api/auth/interfaces/authenticated-user.interface';
import { BrandAccessModule } from '@api/authorization/brand-access/brand-access.module';
import { BrandAccessService } from '@api/authorization/brand-access/brand-access.service';
import { CreatorArticleAccessController } from '@api/collections/creator-payments/controllers/creator-article-access.controller';
import { CreatorPaymentsModule } from '@api/collections/creator-payments/creator-payments.module';
import { CreatorArticleAccessService } from '@api/collections/creator-payments/services/creator-article-access.service';
import type { CreatorDirectoryService } from '@api/collections/creator-payments/services/creator-directory.service';
import type { CreatorSubscriptionsService } from '@api/collections/creator-payments/services/creator-subscriptions.service';
import type { CreditTransfersService } from '@api/collections/credits/services/credit-transfers.service';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { ApiKeyScope, MemberRole } from '@genfeedai/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const ORGANIZATION = 'org_creator';
const BRAND = 'brand_creator';
const OTHER_BRAND = 'brand_other';
const FULL_BODY = '<p>Free opening.</p><p>Paid ending.</p>';

type Setup = {
  brandIds?: string[];
  hasUnlocked?: boolean;
  keyBrandIds?: string[];
  ownsOrganization?: boolean;
  role?: MemberRole;
};

function setup({
  brandIds = [],
  hasUnlocked = false,
  keyBrandIds,
  ownsOrganization = false,
  role,
}: Setup) {
  const transfer = vi.fn();
  const prisma = {
    articleUnlock: {
      findFirst: async () => (hasUnlocked ? { id: 'unlock_1' } : null),
    },
    member: {
      findFirst: async () =>
        role
          ? { brands: brandIds.map((id) => ({ id })), role: { key: role } }
          : null,
    },
    organization: {
      count: async () => (ownsOrganization ? 1 : 0),
      // The organization a key was issued for, with that key.
      findFirst: async () => ({
        apiKeys: [
          {
            expiresAt: null,
            metadata: { allowedBrandIds: keyBrandIds },
            scopes: [ApiKeyScope.ARTICLES_READ],
          },
        ],
        id: ORGANIZATION,
      }),
    },
  } as unknown as PrismaService;
  const directory = {
    findPublicArticle: async () => ({
      accessLevel: 'paid',
      content: FULL_BODY,
      creator: {
        id: BRAND,
        label: 'Ada',
        organizationId: ORGANIZATION,
        slug: 'ada',
      },
      id: 'article_1',
      label: 'Launch notes',
      slug: 'launch-notes',
      unlockPriceCredits: 25,
    }),
    isReaderOnCreatorTeam: async () => true,
  } as unknown as CreatorDirectoryService;
  const subscriptions = {
    getOffer: async () => ({ monthlyPriceCredits: 40, subscription: null }),
  } as unknown as CreatorSubscriptionsService;
  const controller = new CreatorArticleAccessController(
    new CreatorArticleAccessService(
      prisma,
      directory,
      subscriptions,
      { transfer } as unknown as CreditTransfersService,
      new BrandAccessService(prisma),
    ),
  );
  return { controller, transfer };
}

const person = (extra: Partial<AuthenticatedUser> = {}) =>
  ({
    id: 'user_1',
    organizationId: ORGANIZATION,
    userId: 'user_1',
    ...extra,
  }) as AuthenticatedUser;

describe('paid articles for the creator’s own team', () => {
  beforeEach(() => {
    vi.stubEnv('GENFEED_CLOUD', '1');
  });
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it.each([
    ['a member with the brand', { brandIds: [BRAND], role: MemberRole.USER }],
    ['an admin', { role: MemberRole.ADMIN }],
    ['an owner', { role: MemberRole.OWNER }],
    ['an owner without a member row', { ownsOrganization: true }],
  ])('opens the article to %s', async (_label, options) => {
    const { controller } = setup(options);

    await expect(
      controller.getAccess('article_1', person()),
    ).resolves.toMatchObject({
      content: FULL_BODY,
      isBrandAccessRequired: false,
      reason: 'team',
    });
  });

  it('keeps the preview for a member without the brand and sells them nothing', async () => {
    const { controller, transfer } = setup({
      brandIds: [OTHER_BRAND],
      role: MemberRole.USER,
    });

    await expect(
      controller.getAccess('article_1', person()),
    ).resolves.toMatchObject({
      content: null,
      hasAccess: false,
      isBrandAccessRequired: true,
      reason: null,
      subscriptionPriceCredits: null,
      unlockPriceCredits: null,
    });
    await expect(
      controller.unlock('article_1', person()),
    ).rejects.toMatchObject({ errorCode: 'ARTICLE_BRAND_NOT_ASSIGNED' });
    expect(transfer).not.toHaveBeenCalled();
  });

  it('keeps an article open that the member had paid for', async () => {
    const { controller } = setup({
      brandIds: [OTHER_BRAND],
      hasUnlocked: true,
      role: MemberRole.USER,
    });

    await expect(
      controller.getAccess('article_1', person()),
    ).resolves.toMatchObject({
      content: FULL_BODY,
      isBrandAccessRequired: false,
      reason: 'unlocked',
    });
  });

  it.each([
    ['its member lacks the brand', [OTHER_BRAND], undefined, null],
    ['the key is limited to another brand', [BRAND], [OTHER_BRAND], null],
    ['key and member have the brand', [BRAND], [BRAND], FULL_BODY],
  ])(
    'reads through an API key when %s',
    async (_label, brandIds, keyBrandIds, content) => {
      const { controller } = setup({
        brandIds,
        keyBrandIds,
        role: MemberRole.USER,
      });

      await expect(
        controller.getAccess(
          'article_1',
          person({
            apiKeyId: 'key_1',
            isApiKey: true,
            scopes: [ApiKeyScope.ARTICLES_READ],
          }),
        ),
      ).resolves.toMatchObject({ content });
    },
  );

  it('opens the article to a super-admin', async () => {
    const { controller } = setup({});

    await expect(
      controller.getAccess('article_1', person({ isSuperAdmin: true })),
    ).resolves.toMatchObject({ content: FULL_BODY, reason: 'team' });
  });

  it('can reach the brand assignments', () => {
    expect(Reflect.getMetadata('imports', CreatorPaymentsModule)).toContain(
      BrandAccessModule,
    );
  });
});
