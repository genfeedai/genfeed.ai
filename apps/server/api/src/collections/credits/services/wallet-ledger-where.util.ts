import { NotFoundException } from '@api/exceptions/not-found.exception';
import type { PrismaTransactionClient } from '@api/helpers/utils/transaction/transaction.util';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import {
  type BillingAccountScope,
  resolveBillingAccountAccess,
} from '@api/tenancy/billing-account-scope';
import {
  billingAccountScopedWhere,
  scopedWhere,
} from '@api/tenancy/scoped-where';
import type { Prisma } from '@genfeedai/prisma';
import { traced } from '@libs/tracing/traced';

/** The billing account whose wallet this organization spends from, or null. */
export const resolveWalletBillingAccountScope = traced(
  'resolveWalletBillingAccountScope',
  async (
    client: PrismaTransactionClient | PrismaService,
    organizationId: string,
  ): Promise<BillingAccountScope | null> => {
    try {
      return await resolveBillingAccountAccess(organizationId, client);
    } catch (error: unknown) {
      if (error instanceof NotFoundException) {
        return null;
      }
      throw error;
    }
  },
);

/**
 * The ledger of the wallet this organization spends from: every row written
 * against its billing account, whichever linked organization wrote it, plus
 * this organization's own rows that no account tagged (written before the
 * ledger carried the account). The balance an organization sees is that
 * shared wallet, so a total or usage figure read from the organization's
 * rows alone disagrees with it as soon as two organizations share an account
 * or one moves to another. Rows tagged with an account the organization has
 * left are excluded: they belong to the wallet it no longer spends from.
 */
export const walletLedgerWhere = traced(
  'walletLedgerWhere',
  async (
    client: PrismaTransactionClient | PrismaService,
    organizationId: string,
  ): Promise<Prisma.CreditTransactionWhereInput> => {
    const scope = await resolveWalletBillingAccountScope(
      client,
      organizationId,
    );
    if (!scope) {
      return scopedWhere(organizationId);
    }
    return {
      isDeleted: false,
      OR: [
        scopedWhere(organizationId, { billingAccountId: null }),
        billingAccountScopedWhere(scope),
      ],
    };
  },
);
