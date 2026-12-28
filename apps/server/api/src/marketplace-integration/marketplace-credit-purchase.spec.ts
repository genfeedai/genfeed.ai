import type { BetterAuthService } from '@api/auth/better-auth/better-auth.service';
import { BillingAccountsModule } from '@api/collections/billing-accounts/billing-accounts.module';
import { BillingPayerService } from '@api/collections/billing-accounts/services/billing-payer.service';
import type { CreditTransactionsService } from '@api/collections/credits/services/credit-transactions.service';
import type { CreditsUtilsService } from '@api/collections/credits/services/credits.utils.service';
import type { MarketplaceApiClient } from '@api/marketplace-integration/marketplace-api-client';
import { MarketplaceCreditPurchaseModule } from '@api/marketplace-integration/marketplace-credit-purchase.module';
import { MarketplaceCreditPurchaseService } from '@api/marketplace-integration/marketplace-credit-purchase.service';
import { MemberRole } from '@genfeedai/contracts';
import { createMockLogger } from '@libs/logger/logger.mock';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { MODULE_METADATA } from '@nestjs/common/constants';

vi.mock('@genfeedai/config', async (original) => ({
  ...(await original<typeof import('@genfeedai/config')>()),
  usesMeteredCredits: () => true,
}));

function setup(role: MemberRole, enabled = false) {
  const charged: number[] = [];
  const service = new MarketplaceCreditPurchaseService(
    createMockLogger(),
    {
      getCreditQuote: async () => ({ creditPrice: 100, status: 'ok' }),
      recordCreditPurchase: async () => ({
        purchaseId: 'purchase-1',
        status: 'recorded',
      }),
    } as unknown as MarketplaceApiClient,
    {
      checkOrganizationCreditsAvailable: async () => true,
      deductCreditsFromOrganization: async (
        _organizationId: string,
        _userId: string,
        credits: number,
      ) => {
        charged.push(credits);
      },
    } as unknown as CreditsUtilsService,
    { findOne: async () => null } as unknown as CreditTransactionsService,
    { signServiceToken: async () => 'token' } as unknown as BetterAuthService,
    new BillingPayerService(
      asPrismaService({
        member: {
          findFirst: async () => ({
            brands: [{ id: 'brand' }],
            organization: {
              isDeleted: false,
              settings: { isMarketplaceMemberPurchaseEnabled: enabled },
            },
            user: { isDeleted: false, banned: false, handle: 'buyer' },
            role: { key: role },
          }),
        },
      }),
    ),
  );
  const pay = () =>
    service.payWithCredits({
      idempotencyKey: 'attempt-1',
      listingId: 'listing-1',
      organizationId: 'org-1',
      userId: 'user-1',
    });
  return { charged, pay };
}

describe('who may pay for a marketplace listing with credits', () => {
  it.each([MemberRole.OWNER, MemberRole.ADMIN])(
    'takes the credits for an %s',
    async (role) => {
      const { charged, pay } = setup(role);

      await expect(pay()).resolves.toMatchObject({ purchaseId: 'purchase-1' });
      expect(charged).toEqual([100]);
    },
  );

  it('takes nothing for a member without the right and says who can', async () => {
    const { charged, pay } = setup(MemberRole.CREATOR);

    await expect(pay()).rejects.toMatchObject({
      message: 'An owner or admin of this workspace can do this.',
      status: 403,
    });
    expect(charged).toEqual([]);
  });

  it('lets a member spend only with the workspace opt-in', async () => {
    const { charged, pay } = setup(MemberRole.CREATOR, true);
    await expect(pay()).resolves.toMatchObject({ purchaseId: 'purchase-1' });
    expect(charged).toEqual([100]);
  });

  it('has the buyer check in its module', () => {
    expect(
      Reflect.getMetadata(
        MODULE_METADATA.IMPORTS,
        MarketplaceCreditPurchaseModule,
      ),
    ).toContain(BillingAccountsModule);
  });
});
