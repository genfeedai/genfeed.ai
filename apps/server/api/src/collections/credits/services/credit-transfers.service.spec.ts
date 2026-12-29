import type { BillingAccountsService } from '@api/collections/billing-accounts/services/billing-accounts.service';
import type { CreditBalanceService } from '@api/collections/credits/services/credit-balance.service';
import type { CreditTransactionsService } from '@api/collections/credits/services/credit-transactions.service';
import { CreditTransfersService } from '@api/collections/credits/services/credit-transfers.service';
import type { AccessBootstrapCacheService } from '@api/common/services/access-bootstrap-cache.service';
import { TransactionUtil } from '@api/helpers/utils/transaction/transaction.util';
import type { NotificationsPublisherService } from '@api/services/notifications/publisher/notifications-publisher.service';
import * as deployment from '@genfeedai/config';
import { CreditTransferKind } from '@genfeedai/contracts';
import { createMockLogger } from '@libs/logger/logger.mock';
import { asPrismaService } from '@libs/prisma/prisma.mock';

// Wallet and ledger behaviour is covered against PostgreSQL in
// credit-transfers.postgres.spec.ts.
describe('CreditTransfersService', () => {
  it('addresses each wallet balance to its own organization', async () => {
    vi.spyOn(deployment, 'usesMeteredCredits').mockReturnValue(true);
    const published: Array<{ audience: unknown; path: string }> = [];
    const logger = createMockLogger();
    const tx = {
      creditTransaction: { findFirst: async () => null },
      member: { findFirst: async () => null },
      organization: { findFirst: async () => null },
    };
    const service = new CreditTransfersService(
      {
        resolveForOrganization: async (organizationId: string) => ({
          id: `billing-${organizationId}`,
        }),
      } as unknown as BillingAccountsService,
      {
        applyDelta: async () => ({ available: 25, settled: 25 }),
        getOrCreateBalance: async () => ({}),
        toSnapshot: () => ({ available: 100, settled: 100 }),
      } as unknown as CreditBalanceService,
      {
        createTransactionEntry: async () => {},
        getLatestPaidGrantCredits: async () => 100,
      } as unknown as CreditTransactionsService,
      new TransactionUtil(
        asPrismaService({
          $transaction: (work: (client: unknown) => unknown) => work(tx),
        }),
        logger,
      ),
      {
        emit: async (path: string, _payload: unknown, audience: unknown) => {
          published.push({ audience, path });
        },
      } as unknown as NotificationsPublisherService,
      {
        invalidateForOrganization: async () => {},
      } as unknown as AccessBootstrapCacheService,
      logger,
    );

    await service.transfer({
      amount: 100,
      idempotencyKey: 'tip-1',
      kind: CreditTransferKind.TIP,
      payeeOrganizationId: 'org-payee',
      payerOrganizationId: 'org-payer',
      payerUserId: 'user-payer',
    });

    expect(published).toEqual([
      {
        audience: { brandId: null, organizationId: 'org-payer' },
        path: '/credits/org-payer',
      },
      {
        audience: { brandId: null, organizationId: 'org-payee' },
        path: '/credits/org-payee',
      },
    ]);
  });

  it('reports an aborted transfer by name and publishes no balance', async () => {
    vi.spyOn(deployment, 'usesMeteredCredits').mockReturnValue(true);
    const failure = Object.assign(new Error('Foreign key failed'), {
      code: 'P2003',
    });
    const errors: string[] = [];
    const published: string[] = [];
    const logger = createMockLogger({
      error: (message: string) => errors.push(message),
    });
    const service = new CreditTransfersService(
      {} as unknown as BillingAccountsService,
      {} as unknown as CreditBalanceService,
      {
        getLatestPaidGrantCredits: async () => 100,
      } as unknown as CreditTransactionsService,
      new TransactionUtil(
        asPrismaService({ $transaction: () => Promise.reject(failure) }),
        logger,
      ),
      {
        emit: async (path: string) => published.push(path),
      } as unknown as NotificationsPublisherService,
      {} as unknown as AccessBootstrapCacheService,
      logger,
    );

    await expect(
      service.transfer({
        amount: 100,
        idempotencyKey: 'tip-1',
        kind: CreditTransferKind.TIP,
        payeeOrganizationId: 'org-creator',
        payerOrganizationId: 'org-reader',
        payerUserId: 'user-reader',
      }),
    ).rejects.toBe(failure);

    expect(errors).toEqual([
      'Transaction aborted: credits.transfer (foreign_key)',
    ]);
    expect(published).toEqual([]);
  });
});
