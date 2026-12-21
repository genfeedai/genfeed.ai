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
