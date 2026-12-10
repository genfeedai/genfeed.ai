import type { CreditBalanceService } from '@api/collections/credits/services/credit-balance.service';
import type { CreditTransactionsService } from '@api/collections/credits/services/credit-transactions.service';
import { FreeTrialService } from '@api/collections/credits/services/free-trial.service';
import type { AccessBootstrapCacheService } from '@api/common/services/access-bootstrap-cache.service';
import { FreeTrialExpiredException } from '@api/exceptions/business-logic.exception';
import type {
  PrismaTransactionClient,
  TransactionUtil,
} from '@api/helpers/utils/transaction/transaction.util';
import type { NotificationsPublisherService } from '@api/services/notifications/publisher/notifications-publisher.service';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import * as deployment from '@genfeedai/config';
import {
  ActivitySource,
  CreditTransactionCategory,
} from '@genfeedai/contracts';
import type { ConfigService } from '@libs/config/config.service';
import type { LoggerService } from '@libs/logger/logger.service';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const CREATED_AT = new Date('2026-10-01T09:00:00.000Z');
const TRIAL_ENDS_AT = new Date('2026-10-04T09:00:00.000Z');
const IN_WINDOW = new Date('2026-10-03T09:00:00.000Z');
const PAST_WINDOW = new Date('2026-10-04T09:00:00.001Z');

type SubjectOverrides = {
  billingAccount?: {
    creditTransactions?: unknown[];
    organizationLinks?: unknown[];
    organizations?: unknown[];
    subscriptions?: unknown[];
  } | null;
  creditTransactions?: unknown[];
  isProactiveOnboarding?: boolean;
  subscriptions?: unknown[];
  userSubscription?: {
    isDeleted: boolean;
    status?: string;
    stripeSubscriptionId: string | null;
  };
  warmupAccounts?: unknown[];
};

function subject(overrides: SubjectOverrides = {}) {
  return {
    billingAccount:
      overrides.billingAccount === null
        ? null
        : {
            creditTransactions: [],
            organizationLinks: [],
            organizations: [],
            subscriptions: [],
            ...overrides.billingAccount,
          },
    createdAt: CREATED_AT,
    creditTransactions: overrides.creditTransactions ?? [],
    isProactiveOnboarding: overrides.isProactiveOnboarding ?? false,
    subscriptions: overrides.subscriptions ?? [],
    user: { userSubscription: overrides.userSubscription ?? null },
    warmupAccounts: overrides.warmupAccounts ?? [],
  };
}

describe('FreeTrialService', () => {
  const organizationFindFirst = vi.fn();
  const walletFindFirst = vi.fn();
  const walletFindMany = vi.fn();
  const prisma = {
    creditBalance: { findFirst: walletFindFirst, findMany: walletFindMany },
    organization: { findFirst: organizationFindFirst },
  };
  const transaction = vi.fn(
    async (operation: (tx: PrismaTransactionClient) => Promise<unknown>) =>
      operation(prisma as unknown as PrismaTransactionClient),
  );
  const applyDelta = vi.fn();
  const createTransactionEntry = vi.fn();
  const emit = vi.fn();
  const invalidateForOrganization = vi.fn();
  const logger = { log: vi.fn() };
  // Most cases run after a rollout long past, so the window is createdAt+72h.
  const configGet = vi.fn();

  function buildService(): FreeTrialService {
    return new FreeTrialService(
      prisma as unknown as PrismaService,
      { runInTransaction: transaction } as unknown as TransactionUtil,
      {
        applyDelta,
        toSnapshot: (wallet: {
          balance: number;
          earnedBalance?: number;
          heldAmount: number;
          version: number;
        }) => ({
          available: wallet.balance - wallet.heldAmount,
          earned: wallet.earnedBalance ?? 0,
          held: wallet.heldAmount,
          settled: wallet.balance,
          version: wallet.version,
        }),
      } as unknown as CreditBalanceService,
      { createTransactionEntry } as unknown as CreditTransactionsService,
      { emit } as unknown as NotificationsPublisherService,
      { invalidateForOrganization } as unknown as AccessBootstrapCacheService,
      logger as unknown as LoggerService,
      { get: configGet } as unknown as ConfigService,
    );
  }

  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(deployment, 'usesMeteredCredits').mockReturnValue(true);
    vi.spyOn(deployment, 'isSelfHostedDeployment').mockReturnValue(false);
    configGet.mockReturnValue('2026-01-01T00:00:00.000Z');
    organizationFindFirst.mockResolvedValue(subject());
    walletFindFirst.mockResolvedValue({
      balance: 60,
      billingAccountId: 'ba_1',
      heldAmount: 0,
      version: 7,
    });
    applyDelta.mockResolvedValue({ available: 0 });
  });

  afterEach(() => vi.restoreAllMocks());

  describe('getState', () => {
    it('starts the 72-hour window at organization creation', async () => {
      const service = buildService();

      await expect(service.getState('org_1', IN_WINDOW)).resolves.toEqual({
        isTrialExpired: false,
        trialEndsAt: TRIAL_ENDS_AT,
      });
      await expect(service.getState('org_1', PAST_WINDOW)).resolves.toEqual({
        isTrialExpired: true,
        trialEndsAt: TRIAL_ENDS_AT,
      });
    });

    it.each([
      ['a paid credit grant', subject({ creditTransactions: [{ id: 't' }] })],
      [
        'a paid or active subscription',
        subject({ subscriptions: [{ id: 's' }] }),
      ],
      [
        'a Stripe user subscription',
        subject({
          userSubscription: { isDeleted: false, stripeSubscriptionId: 'sub_1' },
        }),
      ],
      [
        'a paid grant on its billing account',
        subject({ billingAccount: { creditTransactions: [{ id: 't' }] } }),
      ],
      [
        'a wallet shared with another organization',
        subject({ billingAccount: { organizationLinks: [{ id: 'l' }] } }),
      ],
      [
        'an operator comp on its billing account',
        subject({ billingAccount: { creditTransactions: [{ id: 'comp' }] } }),
      ],
      ['proactive onboarding', subject({ isProactiveOnboarding: true })],
      ['a warm-up workspace', subject({ warmupAccounts: [{ id: 'w' }] })],
    ])('exempts an organization with %s', async (_label, organization) => {
      organizationFindFirst.mockResolvedValue(organization);

      await expect(
        buildService().getState('org_1', PAST_WINDOW),
      ).resolves.toEqual({ isTrialExpired: false, trialEndsAt: null });
    });

    it('counts an operator comp like a purchase, so comped credits never expire', async () => {
      await buildService().getState('org_1', PAST_WINDOW);

      const select = organizationFindFirst.mock.calls[0][0].select;
      expect(select.creditTransactions.where.OR).toContainEqual({
        amount: { gt: 0 },
        category: {
          in: [CreditTransactionCategory.ADD, CreditTransactionCategory.RESET],
        },
        isDeleted: false,
        OR: [
          {
            source: {
              in: [
                ActivitySource.SUPERADMIN,
                'admin-grant',
                'proactive-onboarding',
                'warmup-handoff',
                'warmup-preparation',
              ],
            },
          },
          { referenceType: 'warmup-account' },
        ],
      });
      expect(select.billingAccount.select.creditTransactions.where).toEqual(
        select.creditTransactions.where,
      );
    });

    it('treats a user subscription still waiting for its first payment as never paid', async () => {
      organizationFindFirst.mockResolvedValue(
        subject({
          userSubscription: {
            isDeleted: false,
            status: 'INCOMPLETE',
            stripeSubscriptionId: 'sub_1',
          },
        }),
      );

      const state = await buildService().getState('org_1', PAST_WINDOW);

      expect(state.isTrialExpired).toBe(true);
    });

    it('treats an abandoned checkout (no Stripe subscription) as never paid', async () => {
      await buildService().getState('org_1', PAST_WINDOW);

      const select = organizationFindFirst.mock.calls[0][0].select;
      expect(select.subscriptions.where).toEqual({
        isDeleted: false,
        OR: [
          {
            status: { not: 'INCOMPLETE' },
            stripeSubscriptionId: { not: null },
          },
          { status: { in: ['ACTIVE', 'TRIALING'] } },
        ],
      });
      expect(select.creditTransactions.where.OR).toContainEqual({
        amount: { gt: 0 },
        category: {
          in: [CreditTransactionCategory.ADD, CreditTransactionCategory.RESET],
        },
        isDeleted: false,
        OR: [
          { referenceType: { startsWith: 'stripe-' } },
          { source: ActivitySource.PAY_AS_YOU_GO },
        ],
      });
    });

    it('never applies without metered billing or on a self-hosted deployment', async () => {
      vi.mocked(deployment.usesMeteredCredits).mockReturnValue(false);
      await expect(
        buildService().getState('org_1', PAST_WINDOW),
      ).resolves.toEqual({ isTrialExpired: false, trialEndsAt: null });

      vi.mocked(deployment.usesMeteredCredits).mockReturnValue(true);
      vi.mocked(deployment.isSelfHostedDeployment).mockReturnValue(true);
      await expect(
        buildService().getState('org_1', PAST_WINDOW),
      ).resolves.toEqual({ isTrialExpired: false, trialEndsAt: null });
      expect(organizationFindFirst).not.toHaveBeenCalled();
    });
  });

  describe('rollout floor (FREE_TRIAL_ROLLOUT_AT)', () => {
    const LEGACY_CREATED_AT = new Date('2025-03-01T00:00:00.000Z');
    const ROLLOUT = '2026-10-11T00:00:00.000Z';
    const LEGACY_ENDS_AT = new Date('2026-10-14T00:00:00.000Z');

    beforeEach(() => {
      configGet.mockReturnValue(ROLLOUT);
    });

    it('gives an organization created long before rollout its window from the rollout', async () => {
      organizationFindFirst.mockResolvedValue({
        ...subject(),
        createdAt: LEGACY_CREATED_AT,
      });

      await expect(
        buildService().getState('org_1', new Date('2026-10-13T00:00:00.000Z')),
      ).resolves.toEqual({
        isTrialExpired: false,
        trialEndsAt: LEGACY_ENDS_AT,
      });
      expect(configGet).toHaveBeenCalledWith('FREE_TRIAL_ROLLOUT_AT');
    });

    it('does not refuse a legacy organization before rollout + 72h, then refuses it', async () => {
      organizationFindFirst.mockImplementation(async () => ({
        ...subject(),
        createdAt: LEGACY_CREATED_AT,
      }));
      const service = buildService();

      await expect(
        service.assertTrialActive(
          'org_1',
          undefined,
          new Date('2026-10-13T23:59:59.000Z'),
        ),
      ).resolves.toBeUndefined();
      await expect(
        service.assertTrialActive('org_1', undefined, LEGACY_ENDS_AT),
      ).rejects.toBeInstanceOf(FreeTrialExpiredException);
    });

    it('expires a legacy organization only after rollout + 72h', async () => {
      organizationFindFirst.mockResolvedValue({
        ...subject(),
        createdAt: LEGACY_CREATED_AT,
      });

      await expect(
        buildService().expireTrialCredits(
          'org_1',
          new Date('2026-10-12T00:00:00.000Z'),
        ),
      ).resolves.toBe(0);
      expect(applyDelta).not.toHaveBeenCalled();
      await expect(
        buildService().expireTrialCredits(
          'org_1',
          new Date('2026-10-14T00:00:01.000Z'),
        ),
      ).resolves.toBe(60);
    });

    it('discovers no candidates before rollout + 72h', async () => {
      await expect(
        buildService().findExpiryCandidates(
          new Date('2026-10-13T00:00:00.000Z'),
          undefined,
          100,
        ),
      ).resolves.toEqual([]);
      expect(walletFindMany).not.toHaveBeenCalled();
    });

    it('keeps createdAt + 72h for an organization created after the rollout', async () => {
      organizationFindFirst.mockResolvedValue({
        ...subject(),
        createdAt: new Date('2026-10-20T09:00:00.000Z'),
      });

      await expect(
        buildService().getState('org_1', new Date('2026-10-21T00:00:00.000Z')),
      ).resolves.toEqual({
        isTrialExpired: false,
        trialEndsAt: new Date('2026-10-23T09:00:00.000Z'),
      });
    });

    it('falls back to the default rollout when the configured value is invalid', async () => {
      configGet.mockReturnValue('not-a-date');
      organizationFindFirst.mockResolvedValue({
        ...subject(),
        createdAt: LEGACY_CREATED_AT,
      });

      await expect(
        buildService().getState('org_1', new Date('2026-10-13T00:00:00.000Z')),
      ).resolves.toMatchObject({ trialEndsAt: LEGACY_ENDS_AT });
    });
  });

  describe('expiredTrialSpendableCredits', () => {
    it('is null while the trial is running, so the whole balance applies', async () => {
      await expect(
        buildService().expiredTrialSpendableCredits('org_1', IN_WINDOW),
      ).resolves.toBeNull();
    });

    it.each([
      ['the earned balance when nothing is held', 25, 0, 25],
      ['what is not held when that is less', 25, 20, 10],
      ['nothing when no earned credits are left', 0, 0, 0],
    ])(
      'is %s once the trial is over',
      async (_label, earned, held, expected) => {
        walletFindFirst.mockResolvedValue({
          balance: 30,
          billingAccountId: 'ba_1',
          earnedBalance: earned,
          heldAmount: held,
          version: 7,
        });

        await expect(
          buildService().expiredTrialSpendableCredits('org_1', PAST_WINDOW),
        ).resolves.toBe(expected);
      },
    );
  });

  describe('assertTrialActive (admission)', () => {
    it('admits an organization inside its window with one cheap read', async () => {
      organizationFindFirst.mockResolvedValueOnce({ createdAt: CREATED_AT });

      await expect(
        buildService().assertTrialActive('org_1', undefined, IN_WINDOW),
      ).resolves.toBeUndefined();
      expect(organizationFindFirst).toHaveBeenCalledTimes(1);
      expect(organizationFindFirst).toHaveBeenCalledWith({
        select: { createdAt: true },
        where: { id: 'org_1', isDeleted: false },
      });
    });

    it('refuses a never-paid organization past its window before the sweep ran', async () => {
      organizationFindFirst.mockResolvedValueOnce({ createdAt: CREATED_AT });

      const refusal = buildService().assertTrialActive(
        'org_1',
        undefined,
        PAST_WINDOW,
      );

      await expect(refusal).rejects.toBeInstanceOf(FreeTrialExpiredException);
      await expect(
        buildService().assertTrialActive('org_1', undefined, PAST_WINDOW),
      ).rejects.toMatchObject({ errorCode: 'INSUFFICIENT_CREDITS' });
    });

    it('admits a paid organization past its window and remembers the exemption', async () => {
      organizationFindFirst
        .mockResolvedValueOnce({ createdAt: CREATED_AT })
        .mockResolvedValueOnce(subject({ subscriptions: [{ id: 's' }] }));
      const service = buildService();

      await service.assertTrialActive('org_1', undefined, PAST_WINDOW);
      await service.assertTrialActive('org_1', undefined, PAST_WINDOW);

      expect(organizationFindFirst).toHaveBeenCalledTimes(2);
    });

    it.each([
      [
        'a shared wallet',
        subject({ billingAccount: { organizations: [{ id: 'o' }] } }),
      ],
      ['a warm-up workspace', subject({ warmupAccounts: [{ id: 'w' }] })],
      ['an operator comp', subject({ creditTransactions: [{ id: 'comp' }] })],
    ])(
      'does not cache an exemption an operator can undo (%s)',
      async (_label, exempt) => {
        organizationFindFirst
          .mockResolvedValueOnce({ createdAt: CREATED_AT })
          .mockResolvedValueOnce(exempt)
          .mockResolvedValueOnce({ createdAt: CREATED_AT })
          .mockResolvedValueOnce(subject());
        const service = buildService();

        await service.assertTrialActive('org_1', undefined, PAST_WINDOW);
        await expect(
          service.assertTrialActive('org_1', undefined, PAST_WINDOW),
        ).rejects.toBeInstanceOf(FreeTrialExpiredException);
        expect(organizationFindFirst).toHaveBeenCalledTimes(4);
      },
    );
  });

  describe('expireTrialCredits (sweep)', () => {
    it('debits the spendable free credits through an EXPIRE ledger entry', async () => {
      const expired = await buildService().expireTrialCredits(
        'org_1',
        PAST_WINDOW,
      );

      expect(expired).toBe(60);
      expect(transaction).toHaveBeenCalledWith(expect.any(Function), {
        isolationLevel: 'Serializable',
      });
      expect(walletFindFirst).toHaveBeenCalledWith({
        where: { isDeleted: false, organizationId: 'org_1' },
      });
      expect(applyDelta).toHaveBeenCalledWith(
        'org_1',
        { balanceDelta: -60, billingAccountId: 'ba_1' },
        prisma,
      );
      expect(createTransactionEntry).toHaveBeenCalledWith(
        'org_1',
        CreditTransactionCategory.EXPIRE,
        60,
        60,
        0,
        ActivitySource.TRIAL_EXPIRED,
        'Free trial ended: unused free credits expired',
        undefined,
        prisma,
        {
          billingAccountId: 'ba_1',
          idempotencyKey: 'free-trial-expired:org_1:7',
          metadata: { trialEndsAt: TRIAL_ENDS_AT.toISOString() },
          referenceId: 'org_1',
          referenceType: 'free-trial',
        },
      );
      expect(emit).toHaveBeenCalledWith('/credits/org_1', { balance: 0 });
      expect(invalidateForOrganization).toHaveBeenCalledWith('org_1');
    });

    it('keeps credits earned from other organizations when the trial ends', async () => {
      walletFindFirst.mockResolvedValue({
        balance: 60,
        billingAccountId: 'ba_1',
        earnedBalance: 25,
        heldAmount: 0,
        version: 7,
      });
      applyDelta.mockResolvedValue({ available: 25 });

      const expired = await buildService().expireTrialCredits(
        'org_1',
        PAST_WINDOW,
      );

      expect(expired).toBe(35);
      expect(applyDelta).toHaveBeenCalledWith(
        'org_1',
        { balanceDelta: -35, billingAccountId: 'ba_1' },
        prisma,
      );
    });

    it('leaves credits held by an in-flight generation for it to settle', async () => {
      walletFindFirst.mockResolvedValue({
        balance: 60,
        billingAccountId: 'ba_1',
        heldAmount: 20,
        version: 3,
      });

      await expect(
        buildService().expireTrialCredits('org_1', PAST_WINDOW),
      ).resolves.toBe(40);
      expect(applyDelta).toHaveBeenCalledWith(
        'org_1',
        { balanceDelta: -40, billingAccountId: 'ba_1' },
        prisma,
      );
    });

    it('is a no-op on a re-run once nothing is spendable', async () => {
      walletFindFirst.mockResolvedValue({
        balance: 0,
        billingAccountId: 'ba_1',
        heldAmount: 0,
        version: 8,
      });

      await expect(
        buildService().expireTrialCredits('org_1', PAST_WINDOW),
      ).resolves.toBe(0);
      expect(applyDelta).not.toHaveBeenCalled();
      expect(createTransactionEntry).not.toHaveBeenCalled();
      expect(emit).not.toHaveBeenCalled();
    });

    it.each([
      ['inside its window', subject(), IN_WINDOW],
      [
        'that paid',
        subject({ creditTransactions: [{ id: 't' }] }),
        PAST_WINDOW,
      ],
      [
        'that is subscribed',
        subject({ subscriptions: [{ id: 's' }] }),
        PAST_WINDOW,
      ],
    ])(
      'never touches an organization %s',
      async (_label, organization, now) => {
        organizationFindFirst.mockResolvedValue(organization);

        await expect(
          buildService().expireTrialCredits('org_1', now),
        ).resolves.toBe(0);
        expect(transaction).not.toHaveBeenCalled();
        expect(walletFindFirst).not.toHaveBeenCalled();
        expect(applyDelta).not.toHaveBeenCalled();
      },
    );

    it('honours a payment that lands between the plain read and the transaction', async () => {
      organizationFindFirst
        .mockResolvedValueOnce(subject())
        .mockResolvedValueOnce(subject({ subscriptions: [{ id: 's' }] }));

      await expect(
        buildService().expireTrialCredits('org_1', PAST_WINDOW),
      ).resolves.toBe(0);
      expect(transaction).toHaveBeenCalledTimes(1);
      expect(applyDelta).not.toHaveBeenCalled();
    });

    it('retries a serialization conflict and then expires once', async () => {
      transaction.mockRejectedValueOnce({ code: 'P2034' });

      await expect(
        buildService().expireTrialCredits('org_1', PAST_WINDOW),
      ).resolves.toBe(60);
      expect(transaction).toHaveBeenCalledTimes(2);
      expect(createTransactionEntry).toHaveBeenCalledTimes(1);
    });
  });

  describe('findExpiryCandidates', () => {
    it('pages wallets with a positive balance of never-paid organizations past the window', async () => {
      walletFindMany.mockResolvedValue([
        { organizationId: 'org_a' },
        { organizationId: null },
      ]);

      await expect(
        buildService().findExpiryCandidates(PAST_WINDOW, 'org_0', 100),
      ).resolves.toEqual(['org_a']);
      const query = walletFindMany.mock.calls[0][0];
      expect(query.take).toBe(100);
      expect(query.orderBy).toEqual({ organizationId: 'asc' });
      expect(query.where).toMatchObject({
        balance: { gt: 0 },
        isDeleted: false,
        organizationId: { gt: 'org_0', not: null },
        organization: {
          is: {
            createdAt: { lte: new Date('2026-10-01T09:00:00.001Z') },
            isDeleted: false,
            isProactiveOnboarding: false,
            warmupAccounts: { none: { isDeleted: false } },
          },
        },
      });
      expect(query.where.organization.is.subscriptions.none).toBeDefined();
      expect(query.where.organization.is.creditTransactions.none).toBeDefined();
      // Billing-account and user subscriptions are excluded up front too.
      expect(query.where.organization.is.NOT).toEqual([
        {
          billingAccount: {
            is: {
              OR: [
                { subscriptions: { some: expect.any(Object) } },
                { creditTransactions: { some: expect.any(Object) } },
              ],
            },
          },
        },
        {
          user: {
            userSubscription: {
              is: {
                isDeleted: false,
                status: { not: 'INCOMPLETE' },
                stripeSubscriptionId: { not: null },
              },
            },
          },
        },
      ]);
    });
  });
});
