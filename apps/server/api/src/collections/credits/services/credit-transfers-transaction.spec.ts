import type { BillingAccountsService } from '@api/collections/billing-accounts/services/billing-accounts.service';
import type { CreditBalanceService } from '@api/collections/credits/services/credit-balance.service';
import type { CreditTransactionsService } from '@api/collections/credits/services/credit-transactions.service';
import { CreditTransfersService } from '@api/collections/credits/services/credit-transfers.service';
import type { AccessBootstrapCacheService } from '@api/common/services/access-bootstrap-cache.service';
import type {
  PrismaTransactionClient,
  TransactionUtil,
} from '@api/helpers/utils/transaction/transaction.util';
import type { NotificationsPublisherService } from '@api/services/notifications/publisher/notifications-publisher.service';
import * as deployment from '@genfeedai/config';
import { CreditTransferKind } from '@genfeedai/contracts';
import { createMockLogger } from '@libs/logger/logger.mock';

describe('CreditTransfersService connection use', () => {
  it('transfers while its transaction holds the only free connection', async () => {
    vi.spyOn(deployment, 'usesMeteredCredits').mockReturnValue(true);
    let isTransactionOpen = false;
    const refuseSecondConnection = (client?: unknown) => {
      if (isTransactionOpen && client !== tx) {
        throw new Error('No free connection outside the transaction');
      }
    };
    const tx = {
      creditTransaction: { findFirst: async () => null },
      member: { findFirst: async () => null },
      organization: { findFirst: async () => null },
    } as unknown as PrismaTransactionClient;
    const service = new CreditTransfersService(
      {
        resolveForOrganization: async (
          organizationId: string,
          client?: unknown,
        ) => {
          refuseSecondConnection(client);
          return { id: `billing-${organizationId}` };
        },
      } as unknown as BillingAccountsService,
      {
        applyDelta: async () => ({ available: 400 }),
        getOrCreateBalance: async () => ({}),
        toSnapshot: () => ({ available: 500, billingAccountId: 'ba_1' }),
      } as unknown as CreditBalanceService,
      {
        createTransactionEntry: async () => ({}),
        // Queries on the ledger service's own connection.
        getLatestPaidGrantCredits: async () => {
          refuseSecondConnection();
          return 100;
        },
      } as unknown as CreditTransactionsService,
      {
        runInTransaction: async (
          work: (client: PrismaTransactionClient) => Promise<unknown>,
        ) => {
          isTransactionOpen = true;
          return await work(tx).finally(() => {
            isTransactionOpen = false;
          });
        },
      } as unknown as TransactionUtil,
      {
        emit: async () => undefined,
      } as unknown as NotificationsPublisherService,
      {
        invalidateForOrganization: async () => undefined,
      } as unknown as AccessBootstrapCacheService,
      createMockLogger(),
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
    ).resolves.toMatchObject({ wasApplied: true });
  });

  it('returns a committed transfer when the paid-grant read is unavailable', async () => {
    vi.spyOn(deployment, 'usesMeteredCredits').mockReturnValue(true);
    const committed = {
      amount: 100,
      balanceAfter: 400,
      metadata: {
        counterpartyOrganizationId: 'org-creator',
        feeAmount: 10,
        grossAmount: 100,
        kind: CreditTransferKind.TIP,
        netAmount: 90,
        payerUserId: 'user-reader',
        transferId: 'transfer-1',
      },
      referenceId: 'transfer-1',
    };
    const tx = {
      creditTransaction: { findFirst: async () => committed },
    } as unknown as PrismaTransactionClient;
    const service = new CreditTransfersService(
      {} as BillingAccountsService,
      {} as CreditBalanceService,
      {
        getLatestPaidGrantCredits: async () => {
          throw new Error('Paid-grant read unavailable');
        },
      } as unknown as CreditTransactionsService,
      {
        runInTransaction: async (
          work: (client: PrismaTransactionClient) => Promise<unknown>,
        ) => await work(tx),
      } as unknown as TransactionUtil,
      {} as NotificationsPublisherService,
      {} as AccessBootstrapCacheService,
      createMockLogger(),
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
    ).resolves.toMatchObject({ transferId: 'transfer-1', wasApplied: false });
  });
});
