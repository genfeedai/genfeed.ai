import { AsyncLocalStorage } from 'node:async_hooks';
import type { BrandAccessService } from '@api/authorization/brand-access/brand-access.service';
import { BillingAccountsService } from '@api/collections/billing-accounts/services/billing-accounts.service';
import { CreditBalanceService } from '@api/collections/credits/services/credit-balance.service';
import { CreditReservationService } from '@api/collections/credits/services/credit-reservation.service';
import { CreditTransactionsService } from '@api/collections/credits/services/credit-transactions.service';
import {
  createWalletSql,
  type WalletTable,
} from '@api/collections/credits/services/credit-wallet-sql.testing';
import { CreditsUtilsService } from '@api/collections/credits/services/credits.utils.service';
import { OrganizationSettingsService } from '@api/collections/organization-settings/services/organization-settings.service';
import { AccessBootstrapCacheService } from '@api/common/services/access-bootstrap-cache.service';
import type { CacheInvalidationService } from '@api/common/services/cache-invalidation.service';
import { TransactionUtil } from '@api/helpers/utils/transaction/transaction.util';
import { NotificationsPublisherService } from '@api/services/notifications/publisher/notifications-publisher.service';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import {
  createInMemoryPrisma,
  createInMemoryTables,
  type Row,
} from '@api/shared/testing/in-memory-tables';
import {
  BillingAccountOrganizationStatus,
  CreditTransactionCategory,
} from '@genfeedai/contracts';
import type { ConfigService } from '@libs/config/config.service';
import { createMockLogger } from '@libs/logger/logger.mock';
import type { RedisService } from '@libs/redis/redis.service';
import type { ModuleRef } from '@nestjs/core';
import { vi } from 'vitest';

export const ORG = 'org-1';
/** Another organization that pays from the same wallet. */
export const SISTER_ORG = 'org-2';
export const MEMBER = 'user-1';
export const ACCOUNT = 'account-1';
export const BRAND = 'brand-1';
/** What the clock reads when a spec starts; each ledger row takes a second. */
export const NOW = new Date('2026-10-15T12:00:00.000Z');

const billingAccount = {
  from: 'billingAccountId',
  table: 'billingAccount',
  to: 'id',
} as const;

const RELATIONS = {
  billingAccount: {
    creditBalances: {
      from: 'id',
      isMany: true,
      table: 'creditBalance',
      to: 'billingAccountId',
    },
  },
  billingAccountOrganization: {
    billingAccount,
    organization: { from: 'organizationId', table: 'organization', to: 'id' },
  },
  creditReservation: { billingAccount },
  ingredient: {
    metadata: { from: 'metadataId', table: 'metadata', to: 'id' },
  },
  metadata: {
    ingredients: {
      from: 'id',
      isMany: true,
      table: 'ingredient',
      to: 'metadataId',
    },
  },
  organization: {
    billingAccount,
    billingAccountLinks: {
      from: 'id',
      isMany: true,
      table: 'billingAccountOrganization',
      to: 'organizationId',
    },
    creditReservations: {
      from: 'id',
      isMany: true,
      table: 'creditReservation',
      to: 'organizationId',
    },
  },
  workflowExecution: {
    workflow: { from: 'workflowId', table: 'workflow', to: 'id' },
  },
} as const;

/** Locks a hold until its transaction ends; changes nothing. */
const LOCK_HOLD = /^SELECT "id" FROM "credit_reservations" [^;]+ FOR UPDATE$/;

/** The access data of one organization, as the cache in Redis holds it. */
const accessKeys = (organizationId: string) =>
  `access-bootstrap:org-keys:${organizationId}`;

/**
 * One wallet of 100 credits that two organizations pay from. The ledger, the
 * holds, the wallet and its accounts are the real services on in-memory
 * tables; Redis is a fake. A query on a second connection that an open
 * transaction waits for fails, as it does when the pool is empty. A spec with
 * tables of its own passes what the database knows about them.
 */
export function createCreditsWorld({
  defaults,
  relations,
  unique,
}: Parameters<typeof createInMemoryTables>[0] = {}) {
  const tables = createInMemoryTables({
    defaults: {
      creditBalance: {
        balance: 0,
        earnedBalance: 0,
        earnedSpent: 0,
        heldAmount: 0,
        version: 0,
      },
      ...defaults,
    },
    relations: { ...RELATIONS, ...relations },
    unique: {
      creditReservation: {
        columns: ['organizationId', 'idempotencyKey'],
        where: { isDeleted: false },
      },
      creditTransaction: {
        columns: ['idempotencyKey'],
        where: { isDeleted: false },
      },
      ...unique,
    },
  });
  /** What clients of the app were told, oldest first. */
  const events: Row[] = [];
  /** Every line of the log with its details, oldest first. */
  const logged: unknown[][] = [];
  /** The errors in the log, oldest first. */
  const errors: string[] = [];
  /** The errors and warnings in the log, oldest first. */
  const problems: string[] = [];
  /** The options of every transaction asked for, oldest first. */
  const transactions: Row[] = [];
  /** Set for all work that a transaction waits for. */
  const insideTransaction = new AsyncLocalStorage<true>();
  const world = {
    /** Runs before each query, as `creditTransaction.create`. */
    onQuery: (_statement: string, _args: Row): void => {},
    /** Runs before a transaction starts; throw to keep it from starting. */
    onTransaction: (): void => {},
    /** Runs before an event goes out; throw to make Redis fail. */
    onPublish: (): void => {},
  };
  const client = createInMemoryPrisma(tables, {
    methods: (own) => {
      const changeWallet = createWalletSql(
        (own as Record<string, WalletTable>).creditBalance,
      );
      return {
        $executeRaw: async () => 0,
        // Transactions run one after another, so a row needs no lock.
        $queryRaw: async (statement: Parameters<typeof changeWallet>[0]) =>
          LOCK_HOLD.test(statement.sql) ? [] : changeWallet(statement),
      };
    },
    onQuery: (statement, args, isInTransaction) => {
      if (insideTransaction.getStore() && !isInTransaction)
        throw new Error('Timed out waiting for a database connection');
      // Rows are read back in the order they were written.
      if (statement === 'creditTransaction.create')
        vi.setSystemTime(Date.now() + 1000);
      world.onQuery(statement, args);
    },
  }) as Row & {
    $transaction: (work: (tx: unknown) => Promise<unknown>) => Promise<unknown>;
  };
  const prisma = new Proxy(client, {
    get: (known, name: string) =>
      name === '$transaction'
        ? async (work: (tx: unknown) => Promise<unknown>, options: Row) => {
            transactions.push(options);
            world.onTransaction();
            return known.$transaction((tx) =>
              insideTransaction.run(true, () => work(tx)),
            );
          }
        : known[name],
  }) as unknown as PrismaService;

  /** The organizations whose access data is cached. */
  const cachedAccess = new Set([ORG, SISTER_ORG]);
  const redis = {
    getPublisher: () => ({
      smembers: async () => [],
      unlink: async (key: string) => {
        for (const organizationId of cachedAccess)
          if (accessKeys(organizationId) === key)
            cachedAccess.delete(organizationId);
      },
    }),
    publish: async (_channel: string, event: Row) => {
      world.onPublish();
      events.push(event);
    },
  } as unknown as RedisService;

  const logger = createMockLogger({
    error: (message: string, ...details: unknown[]) => {
      logged.push([message, ...details]);
      errors.push(message);
      problems.push(message);
    },
    log: (message: string, ...details: unknown[]) =>
      logged.push([message, ...details]),
    warn: (message: string, ...details: unknown[]) => {
      logged.push([message, ...details]);
      problems.push(message);
    },
  });
  const balances = new CreditBalanceService(prisma, logger);
  const ledger = new CreditTransactionsService(prisma, logger, balances, {
    invalidate: async () => undefined,
  } as unknown as CacheInvalidationService);
  const transactionUtil = new TransactionUtil(prisma, logger);
  const reservations = new CreditReservationService(
    prisma,
    logger,
    balances,
    ledger,
    transactionUtil,
  );
  const service = new CreditsUtilsService(
    logger,
    prisma,
    new BillingAccountsService(prisma, logger),
    balances,
    reservations,
    ledger,
    new OrganizationSettingsService(
      prisma,
      logger,
      {} as unknown as ModuleRef,
      {} as unknown as ConfigService,
    ),
    new NotificationsPublisherService(
      redis,
      {} as unknown as BrandAccessService,
    ),
    new AccessBootstrapCacheService(redis, logger),
    transactionUtil,
  );

  tables.insert('billingAccount', { id: ACCOUNT });
  for (const id of [ORG, SISTER_ORG]) {
    tables.insert('organization', { billingAccountId: ACCOUNT, id });
    tables.insert('billingAccountOrganization', {
      billingAccountId: ACCOUNT,
      organizationId: id,
      status: BillingAccountOrganizationStatus.LINKED,
    });
    tables.insert('organizationSetting', {
      hasEverHadCredits: false,
      id: `settings-${id}`,
      organizationId: id,
    });
  }
  tables.insert('brand', { id: BRAND, organizationId: ORG });
  const wallet = tables.insert('creditBalance', {
    balance: 100,
    billingAccountId: ACCOUNT,
    organizationId: ORG,
  });

  return {
    cachedAccess,
    errors,
    events,
    logged,
    logger,
    /** Adds a ledger row the wallet already counts. */
    record: (
      category: CreditTransactionCategory,
      amount: number,
      columns: Row = {},
    ) =>
      tables.insert('creditTransaction', {
        amount,
        billingAccountId: ACCOUNT,
        category,
        organizationId: ORG,
        ...columns,
      }),
    prisma,
    problems,
    reservations,
    /** The rows of a table, oldest first. */
    rows: (table: string): readonly Row[] => tables.table(table),
    seed: tables.insert,
    service,
    transactions,
    wallet,
    world,
  };
}

export type CreditsWorld = ReturnType<typeof createCreditsWorld>;
