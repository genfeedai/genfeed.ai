import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  ACCOUNT,
  BRAND,
  MEMBER,
  NOW,
  ORG,
  SISTER_ORG,
} from '@api/collections/credits/services/credits.world.testing';
import {
  CODE,
  createReferralsWorld,
  DAY,
  NEWCOMER,
  REFERRED,
  REFERRED_MEMBER,
  REFERRED_ORG,
  REFERRED_SISTER_ORG,
  REFERRER,
  type ReferralsWorld,
} from '@api/collections/referrals/services/referrals.world.testing';
import type { Row } from '@api/shared/testing/in-memory-tables';
import { uniqueViolation } from '@api/shared/testing/unique-violation.fixture';
import {
  ActivityKey,
  ActivitySource,
  BillingAccountOrganizationStatus,
  CreditTransactionCategory,
  ReferralClaimStatus,
  ReferralRewardStatus,
  ReferralStatus,
} from '@genfeedai/contracts';
import {
  getBrandLimit,
  runWithBrandLimit,
} from '@libs/prisma/brand-limit.context';
import {
  discoverBillingAccountModelNames,
  discoverTenantModels,
} from '@libs/prisma/discover-tenant-models';
import { runWithTenantContext } from '@libs/prisma/tenant-context';
import { assertTenantScopedQuery } from '@libs/prisma/tenant-guard';

const MINUTE = 60 * 1000;
const RANDOM_CODE = /^[2-9a-hjkmnp-z]{12}$/;
const OLDER = new Date(NOW.getTime() - 10 * DAY);
const OLD = new Date(NOW.getTime() - 5 * DAY);
const { DETACHED } = BillingAccountOrganizationStatus;
const { CANCELLED, FAILED, GRANTED, PENDING, PROCESSING, REVERSED } =
  ReferralRewardStatus;

const SCHEMA = readFileSync(
  resolve(
    __dirname,
    '../../../../../../../packages/prisma/prisma/schema.prisma',
  ),
  'utf8',
);
const TENANT_MODELS = new Set(
  discoverTenantModels(SCHEMA).map(({ model }) => model),
);
const BILLING_MODELS = discoverBillingAccountModelNames(SCHEMA);

const later = (time: number) => new Date(NOW.getTime() + time);

describe('ReferralsService', () => {
  let app: ReferralsWorld;
  let service: ReferralsWorld['service'];

  beforeEach(() => {
    vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
    vi.stubEnv('GENFEED_CLOUD', 'true');
    app = createReferralsWorld();
    ({ service } = app);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.useRealTimers();
  });

  /** A deployment without organization billing. */
  const useCommunityMode = () => {
    vi.stubEnv('GENFEED_CLOUD', '');
    vi.stubEnv('NEXT_PUBLIC_GENFEED_CLOUD', '');
  };

  /** Holds every query to the tenant of the request, as the cloud does. */
  const guardTenants = () => {
    app.world.onQuery = (statement, args) => {
      const [delegate, operation] = statement.split('.');
      assertTenantScopedQuery({
        args,
        billingAccountModelNames: BILLING_MODELS,
        isCloud: true,
        model: delegate[0].toUpperCase() + delegate.slice(1),
        operation,
        tenantModelNames: TENANT_MODELS,
      });
    };
  };

  /** Runs `react` before the first query that `wanted` picks. */
  const onFirst = (
    wanted: (statement: string, args: Row) => boolean,
    react: () => void,
  ) => {
    let isDone = false;
    app.world.onQuery = (statement, args) => {
      if (isDone || !wanted(statement, args)) return;
      isDone = true;
      react();
    };
  };

  const writesStatus = (status: ReferralRewardStatus) => {
    return (statement: string, args: Row) =>
      statement === 'referralReward.updateMany' &&
      (args.data as Row).status === status;
  };

  /** A named code, and primary codes of another member and another account. */
  const seedOtherCodes = (columns: Row = {}): Row[] => [
    app.seedCode({ ...columns, code: 'named' }),
    app.seedCode({
      ...columns,
      code: 'foreign',
      isPrimary: true,
      ownerUserId: 'user-9',
    }),
    app.seedCode({
      ...columns,
      code: 'elsewhere',
      isPrimary: true,
      rewardBillingAccountId: 'account-9',
    }),
  ];

  const seedDueReward = (columns: Row = {}) =>
    app.seedReward(app.seedReferral(app.seedCode()), columns);

  describe('claiming a code', () => {
    const SUBSCRIPTION = { stripeSubscriptionId: 'sub-1' };
    const PURCHASE = { amount: 500, source: ActivitySource.PAY_AS_YOU_GO };
    const claim = (code = CODE) => service.claim(NEWCOMER, code);

    it('ties a new account to the code for twelve months', async () => {
      const code = app.seedCode();
      const other = app.seedReferral(code, {
        referredBillingAccountId: 'account-9',
      });

      await expect(claim('  LAUNCH10 ')).resolves.toEqual({
        isAccepted: true,
        status: ReferralClaimStatus.ACCEPTED,
      });
      expect(app.rows('referral')).toEqual([
        other,
        expect.objectContaining({
          attributedAt: NOW,
          codeId: code.id,
          referredBillingAccountId: REFERRED,
          referredOrganizationId: REFERRED_ORG,
          referrerBillingAccountId: ACCOUNT,
          referrerOrganizationId: ORG,
          rewardEndsAt: new Date('2027-10-15T12:00:00.000Z'),
          status: ReferralStatus.ACTIVE,
        }),
      ]);
    });

    it.each([
      ['unknown', () => undefined],
      ['turned off', () => app.seedCode({ isActive: false })],
      ['deleted', () => app.seedCode({ isDeleted: true })],
    ])('does not accept a code that is %s', async (_name, arrange) => {
      arrange();
      await expect(claim()).resolves.toEqual({
        isAccepted: false,
        status: ReferralClaimStatus.INVALID,
      });
      expect(app.rows('referral')).toEqual([]);
    });

    it('keeps the first code an account claimed', async () => {
      const first = app.seedCode();
      app.seedCode({ code: 'second' });
      await claim();

      await expect(claim('second')).resolves.toEqual({
        isAccepted: false,
        status: ReferralClaimStatus.ALREADY_ATTRIBUTED,
      });
      expect(app.rows('referral').map(({ codeId }) => codeId)).toEqual([
        first.id,
      ]);
      app.seed('creditTransaction', {
        ...PURCHASE,
        organizationId: REFERRED_ORG,
      });
      await expect(claim('second')).resolves.toMatchObject({
        status: ReferralClaimStatus.ALREADY_ATTRIBUTED,
      });
    });

    it('accepts one of two claims made at the same time', async () => {
      const code = app.seedCode();
      onFirst(
        (statement) => statement === 'referral.create',
        () => app.seedReferral(code),
      );

      await expect(claim()).resolves.toEqual({
        isAccepted: false,
        status: ReferralClaimStatus.ALREADY_ATTRIBUTED,
      });
      expect(app.rows('referral')).toHaveLength(1);
    });

    it('fails when the claim cannot be stored', async () => {
      app.seedCode();
      onFirst(
        (statement) => statement === 'referral.create',
        () => {
          throw new Error('Database is down');
        },
      );
      await expect(claim()).rejects.toThrow('Database is down');
    });

    it('may claim again when the earlier referral was deleted', async () => {
      app.seedReferral(app.seedCode(), { isDeleted: true });
      await expect(claim()).resolves.toMatchObject({ isAccepted: true });
    });

    it.each<[string, () => void]>([
      [
        'owns the code itself',
        () => {
          for (const code of app.rows('referralCode'))
            Object.assign(code, { rewardBillingAccountId: REFERRED });
        },
      ],
      [
        'shares a member with the owner',
        () =>
          app.seed('billingAccountMember', {
            billingAccountId: ACCOUNT,
            userId: REFERRED_MEMBER,
          }),
      ],
      [
        'bought credits before',
        () =>
          app.seed('creditTransaction', {
            ...PURCHASE,
            organizationId: REFERRED_ORG,
          }),
      ],
      [
        'bought credits in another of its organizations',
        () =>
          app.seed('creditTransaction', {
            ...PURCHASE,
            organizationId: REFERRED_SISTER_ORG,
          }),
      ],
      [
        'bought credits in an organization without a link',
        () => {
          for (const link of app.rows('billingAccountOrganization'))
            Object.assign(link, { isDeleted: true });
          app.seed('creditTransaction', {
            ...PURCHASE,
            organizationId: REFERRED_ORG,
          });
        },
      ],
      [
        'has a subscription',
        () =>
          app.seed('subscription', {
            ...SUBSCRIPTION,
            organizationId: REFERRED_ORG,
          }),
      ],
      [
        'has a subscription in another of its organizations',
        () =>
          app.seed('subscription', {
            ...SUBSCRIPTION,
            organizationId: REFERRED_SISTER_ORG,
          }),
      ],
    ])('does not accept an account that %s', async (_name, arrange) => {
      app.seedCode();
      arrange();
      await expect(claim()).resolves.toEqual({
        isAccepted: false,
        status: ReferralClaimStatus.INELIGIBLE,
      });
      expect(app.rows('referral')).toEqual([]);
    });

    it('looks past everything that is not a payment of this account', async () => {
      app.seedCode();
      const own = { organizationId: REFERRED_ORG };
      const purchase = { ...PURCHASE, ...own };
      app.seed('creditTransaction', { ...purchase, isDeleted: true });
      app.seed('creditTransaction', { ...purchase, amount: 0 });
      app.seed('creditTransaction', {
        ...purchase,
        source: ActivitySource.SCRIPT,
      });
      app.seed('creditTransaction', { ...PURCHASE, organizationId: ORG });
      app.seed('subscription', { ...own, stripeSubscriptionId: null });
      app.seed('subscription', { ...own, ...SUBSCRIPTION, isDeleted: true });
      app.seed('subscription', { ...SUBSCRIPTION, organizationId: ORG });
      app.seed('billingAccountMember', {
        billingAccountId: ACCOUNT,
        isDeleted: true,
        userId: REFERRED_MEMBER,
      });
      app.seed('billingAccountMember', {
        billingAccountId: REFERRED,
        isDeleted: true,
        userId: MEMBER,
      });

      await expect(claim()).resolves.toMatchObject({ isAccepted: true });
    });

    it.each<[string, () => void]>([
      [
        'was unlinked',
        () => {
          for (const link of app.rows('billingAccountOrganization'))
            if (link.organizationId === REFERRED_SISTER_ORG)
              Object.assign(link, { status: DETACHED });
        },
      ],
      [
        'was deleted',
        () => {
          for (const organization of app.rows('organization'))
            if (organization.id === REFERRED_SISTER_ORG)
              Object.assign(organization, { isDeleted: true });
        },
      ],
    ])(
      'forgets the payments of an organization that %s',
      async (_name, arrange) => {
        app.seedCode();
        app.seed('subscription', {
          ...SUBSCRIPTION,
          organizationId: REFERRED_SISTER_ORG,
        });
        arrange();
        await expect(claim()).resolves.toMatchObject({ isAccepted: true });
      },
    );

    it('needs a member of the billing account', async () => {
      app.seedCode();
      await expect(
        service.claim({ ...NEWCOMER, userId: MEMBER }, CODE),
      ).rejects.toThrow('Billing account membership required');
      for (const member of app.rows('billingAccountMember'))
        Object.assign(member, { isDeleted: true });
      await expect(claim()).rejects.toThrow(
        'Billing account membership required',
      );
      expect(app.rows('referral')).toEqual([]);
    });
  });

  it('answers every request inside its own tenant', async () => {
    guardTenants();
    const primary = await runWithTenantContext({ organizationId: ORG }, () =>
      service.getMine(REFERRER),
    );
    const named = await runWithTenantContext({ organizationId: ORG }, () =>
      service.createCode(REFERRER, { brandId: BRAND, code: 'named' }),
    );
    await runWithTenantContext({ organizationId: ORG }, async () => {
      await service.setCodeActive(REFERRER, named.id, false);
      await service.listMyRewards(REFERRER);
    });
    await expect(
      runWithTenantContext({ organizationId: REFERRED_ORG }, () =>
        service.claim(NEWCOMER, primary.code),
      ),
    ).resolves.toMatchObject({ isAccepted: true });
    await expect(
      runWithTenantContext({ organizationId: ORG }, () =>
        service.claim(NEWCOMER, primary.code),
      ),
    ).rejects.toThrow(
      'Organization does not match the authenticated tenant context',
    );
  });

  describe('earning a reward', () => {
    const buy = (columns: Row = {}) =>
      service.recordPaygPurchase({
        currency: 'usd',
        grossAmountCents: 12_000,
        netAmountCents: 10_009,
        organizationId: REFERRED_ORG,
        purchasedCredits: 20_000,
        stripeCheckoutSessionId: 'cs-new',
        stripePaymentIntentId: 'pi-new',
        ...columns,
      });

    it('promises a tenth of the net price after seven days', async () => {
      const code = app.seedCode();
      const referral = app.seedReferral(code);
      await buy();

      expect(app.rows('referralReward')).toEqual([
        expect.objectContaining({
          eligibleAt: later(7 * DAY),
          grossAmountCents: 12_000,
          netAmountCents: 10_009,
          nextAttemptAt: later(7 * DAY),
          purchasedCredits: 20_000,
          referralCodeId: code.id,
          referralId: referral.id,
          rewardCredits: 1_000,
          status: PENDING,
          stripeCheckoutSessionId: 'cs-new',
          stripePaymentIntentId: 'pi-new',
        }),
      ]);
      expect(app.entries()).toEqual([]);

      vi.setSystemTime(later(7 * DAY - 1));
      await service.settleDueRewards();
      expect(app.wallet.balance).toBe(100);
      vi.setSystemTime(later(7 * DAY));
      await service.settleDueRewards();
      expect(app.wallet.balance).toBe(1_100);
    });

    it('rewards a euro purchase like the same purchase in dollars', async () => {
      app.seedReferral(app.seedCode());
      await buy({
        currency: 'eur',
        grossAmountCents: 10_800,
        netAmountCents: 9_000,
      });
      expect(app.rows('referralReward')).toEqual([
        expect.objectContaining({
          grossAmountCents: 12_000,
          netAmountCents: 10_000,
          rewardCredits: 1_000,
        }),
      ]);
    });

    it('counts a purchase of any organization of the account', async () => {
      app.seedReferral(app.seedCode());
      await buy({ organizationId: REFERRED_SISTER_ORG });
      expect(app.rows('referralReward')).toHaveLength(1);
    });

    it('stores whole, non-negative amounts', async () => {
      app.seedReferral(app.seedCode());
      await buy({
        grossAmountCents: -1,
        netAmountCents: 100.9,
        purchasedCredits: -5,
      });
      await buy({
        grossAmountCents: 120.9,
        purchasedCredits: 7.9,
        stripeCheckoutSessionId: 'cs-2',
      });
      expect(app.rows('referralReward')).toEqual([
        expect.objectContaining({
          grossAmountCents: 0,
          netAmountCents: 100,
          purchasedCredits: 0,
          rewardCredits: 10,
        }),
        expect.objectContaining({ grossAmountCents: 120, purchasedCredits: 7 }),
      ]);
    });

    it('rewards one checkout once', async () => {
      app.seedReferral(app.seedCode());
      await buy();
      await buy();
      expect(app.rows('referralReward')).toHaveLength(1);
    });

    it('fails when the reward cannot be stored', async () => {
      app.seedReferral(app.seedCode());
      onFirst(
        (statement) => statement === 'referralReward.create',
        () => {
          throw new Error('Database is down');
        },
      );
      await expect(buy()).rejects.toThrow('Database is down');
    });

    it.each<[string, Row, Row]>([
      ['the twelve months are over', { rewardEndsAt: NOW }, {}],
      ['the referral was deleted', { isDeleted: true }, {}],
      ['the referral was blocked', { status: ReferralStatus.BLOCKED }, {}],
      [
        'someone else was referred',
        { referredBillingAccountId: 'account-9' },
        {},
      ],
      ['a tenth is less than one credit', {}, { netAmountCents: 9 }],
      ['nothing was paid', {}, { netAmountCents: -500 }],
    ])('earns nothing when %s', async (_name, referral, purchase) => {
      app.seedReferral(app.seedCode(), referral);
      await buy(purchase);
      expect(app.rows('referralReward')).toEqual([]);
    });

    it('earns nothing without organization billing', async () => {
      app.seedReferral(app.seedCode());
      useCommunityMode();
      await buy();
      expect(app.rows('referralReward')).toEqual([]);
    });
  });

  describe('paying out rewards', () => {
    it('pays a due reward into the wallet of the owner once', async () => {
      const reward = seedDueReward({
        attemptCount: 1,
        failureReason: 'Earlier trouble',
      });

      await Promise.all([
        service.settleDueRewards(),
        service.settleDueRewards(),
      ]);
      await service.settleDueRewards();

      expect(app.wallet.balance).toBe(1_100);
      const [entry, ...others] = app.rows('creditTransaction');
      expect(others).toEqual([]);
      expect(entry).toMatchObject({
        amount: 1_000,
        billingAccountId: ACCOUNT,
        category: CreditTransactionCategory.ADD,
        description: 'Affiliate purchase reward',
        metadata: {
          expiresAt: '2027-10-15T12:00:00.000Z',
          referralId: reward.referralId,
          referralRewardId: reward.id,
          stripeCheckoutSessionId: 'cs-1',
        },
        organizationId: ORG,
        referenceId: reward.id,
        referenceType: 'referral-reward',
        source: ActivitySource.REFERRAL,
      });
      expect(reward).toMatchObject({
        attemptCount: 2,
        failureReason: null,
        grantedAt: later(1_000),
        grantTransactionId: entry.id,
        lockedAt: null,
        status: GRANTED,
      });
      expect(app.activities).toEqual([
        {
          key: ActivityKey.CREDITS_ADD,
          organizationId: ORG,
          source: ActivitySource.REFERRAL,
          userId: MEMBER,
          value: '1000',
        },
      ]);
      expect(app.problems).toEqual([]);
    });

    it('keeps the payout when the activity feed fails', async () => {
      const reward = seedDueReward();
      app.hooks.onActivity = () => {
        throw new Error('Feed is down');
      };
      await service.settleDueRewards();
      expect(reward.status).toBe(GRANTED);
      expect(app.problems).toEqual([
        'Referral reward activity emission failed',
      ]);
    });

    it('leaves rewards that are not due', async () => {
      const referral = app.seedReferral(app.seedCode());
      const waiting = [
        { nextAttemptAt: later(1) },
        { isDeleted: true },
        { status: CANCELLED },
        { status: GRANTED },
        { status: REVERSED },
        { lockedAt: NOW },
        { lockedAt: later(-10 * MINUTE), status: PROCESSING },
      ].map((columns) => app.seedReward(referral, columns));
      const before = structuredClone(waiting);

      await service.settleDueRewards();
      expect(waiting).toEqual(before);
      expect(app.entries()).toEqual([]);
    });

    it('pays fifty at a time, the longest waiting first', async () => {
      const referral = app.seedReferral(app.seedCode());
      const last = app.seedReward(referral);
      for (let count = 0; count < 50; count += 1)
        app.seedReward(referral, {
          nextAttemptAt: later(-1),
          rewardCredits: 1,
        });

      await service.settleDueRewards();
      expect(app.wallet.balance).toBe(150);
      expect(last.status).toBe(PENDING);
      const paid = () =>
        app.rows('referralReward').filter(({ status }) => status === GRANTED);
      expect(paid()).toHaveLength(50);
      await service.settleDueRewards();
      expect(app.wallet.balance).toBe(1_150);
      expect(paid()).toHaveLength(51);
    });

    it('cancels a reward that is worth nothing', async () => {
      const reward = seedDueReward({ rewardCredits: 0 });
      const paid = app.seedReward(app.rows('referral')[0]);
      await service.settleDueRewards();
      expect(reward).toMatchObject({
        cancelledAt: NOW,
        lockedAt: null,
        status: CANCELLED,
      });
      expect(paid.status).toBe(GRANTED);
      expect(app.wallet.balance).toBe(1_100);
    });

    const change = (table: string, id: unknown, columns: Row) => {
      for (const row of app.rows(table))
        if (id === undefined || row.id === id || row.organizationId === id)
          Object.assign(row, columns);
    };

    it.each<[string, () => void]>([
      ['was deleted', () => change('organization', ORG, { isDeleted: true })],
      [
        'left the billing account',
        () => change('billingAccountOrganization', ORG, { status: DETACHED }),
      ],
      [
        'has a deleted link to the billing account',
        () => change('billingAccountOrganization', ORG, { isDeleted: true }),
      ],
    ])(
      'pays another organization of the account when the first %s',
      async (_name, arrange) => {
        const reward = seedDueReward();
        arrange();
        await service.settleDueRewards();
        expect(reward.status).toBe(GRANTED);
        expect(app.entries()).toEqual([
          expect.objectContaining({
            amount: 1_000,
            organizationId: SISTER_ORG,
          }),
        ]);
        expect(app.activities).toEqual([
          expect.objectContaining({ organizationId: SISTER_ORG }),
        ]);
      },
    );

    it.each<[string, () => void]>([
      [
        'no organization is left',
        () => {
          change('organization', ORG, { isDeleted: true });
          change('organization', SISTER_ORG, { isDeleted: true });
        },
      ],
      [
        'no organization is linked',
        () =>
          change('billingAccountOrganization', undefined, {
            status: DETACHED,
          }),
      ],
      [
        'every link was deleted',
        () =>
          change('billingAccountOrganization', undefined, { isDeleted: true }),
      ],
      [
        'only strangers are left',
        () => {
          change('billingAccountOrganization', ORG, {
            billingAccountId: REFERRED,
          });
          change('billingAccountOrganization', SISTER_ORG, {
            billingAccountId: REFERRED,
          });
        },
      ],
      [
        'the code was deleted',
        () => change('referralCode', undefined, { isDeleted: true }),
      ],
      [
        'the referral was blocked',
        () => change('referral', undefined, { status: ReferralStatus.BLOCKED }),
      ],
    ])('does not pay when %s', async (_name, arrange) => {
      const reward = seedDueReward();
      arrange();
      await service.settleDueRewards();
      expect(reward).toMatchObject({
        failureReason: 'Referral reward destination is no longer eligible',
        status: FAILED,
      });
      expect(app.entries()).toEqual([]);
      expect(app.wallet.balance).toBe(100);
    });

    it('pays what was earned before the code was paused', async () => {
      const reward = seedDueReward();
      change('referralCode', undefined, { isActive: false });

      await service.settleDueRewards();

      expect(reward).toMatchObject({ failureReason: null, status: GRANTED });
      expect(app.entries()).toHaveLength(1);
      expect(app.wallet.balance).toBe(100 + Number(reward.rewardCredits));
    });

    it('pays a reward that a paused code held back', async () => {
      const reward = seedDueReward();
      change('referralCode', undefined, { isActive: false });
      Object.assign(reward, {
        attemptCount: 3,
        failureReason: 'Referral reward destination is no longer eligible',
        status: FAILED,
      });

      await service.settleDueRewards();
      await service.settleDueRewards();

      expect(reward).toMatchObject({ failureReason: null, status: GRANTED });
      expect(app.entries()).toHaveLength(1);
    });

    it('pays the organization the code belongs to', async () => {
      const code = app.seedCode({ rewardOrganizationId: SISTER_ORG });
      app.seedReward(app.seedReferral(code));
      await service.settleDueRewards();
      expect(app.entries()).toEqual([
        expect.objectContaining({ organizationId: SISTER_ORG }),
      ]);
    });

    it('does not call a reward paid without its ledger entry', async () => {
      const reward = seedDueReward();
      onFirst(
        (statement) =>
          statement === 'creditTransaction.findFirst' &&
          app.rows('creditTransaction').length > 0,
        () =>
          Object.assign(app.rows('creditTransaction')[0], { isDeleted: true }),
      );
      await service.settleDueRewards();
      expect(reward).toMatchObject({
        failureReason: 'Referral reward ledger transaction was not persisted',
        grantTransactionId: null,
        status: FAILED,
      });
    });

    it.each([
      [0, 2],
      [1, 4],
      [8, 512],
      [30, 1_024],
    ])(
      'after %i failed attempts tries again in %i minutes',
      async (attemptCount, minutes) => {
        const reward = seedDueReward({ attemptCount });
        onFirst(
          (statement) => statement === 'creditTransaction.create',
          () => {
            throw new Error('x'.repeat(600));
          },
        );
        await service.settleDueRewards();

        expect(reward).toMatchObject({
          attemptCount: attemptCount + 1,
          failureReason: 'x'.repeat(500),
          lockedAt: null,
          status: FAILED,
        });
        expect(app.wallet.balance).toBe(100);
        expect(app.errors).toContain('Referral reward settlement failed');
        const retryAt = (reward.nextAttemptAt as Date).getTime();
        expect(retryAt - Date.now()).toBe(minutes * MINUTE);

        vi.setSystemTime(retryAt);
        await service.settleDueRewards();
        expect(reward.status).toBe(GRANTED);
        expect(app.wallet.balance).toBe(1_100);
      },
    );

    it('does not pay again when only the last step had failed', async () => {
      const reward = seedDueReward();
      onFirst(writesStatus(GRANTED), () => {
        throw new Error('Database is down');
      });
      await service.settleDueRewards();
      expect(reward).toMatchObject({
        failureReason: 'Database is down',
        status: FAILED,
      });
      expect(app.wallet.balance).toBe(1_100);

      change('organization', ORG, { isDeleted: true });
      vi.setSystemTime(later(DAY));
      await service.settleDueRewards();
      expect(app.wallet.balance).toBe(1_100);
      const [entry, ...others] = app.rows('creditTransaction');
      expect(others).toEqual([]);
      expect(reward).toMatchObject({
        grantTransactionId: entry.id,
        status: GRANTED,
      });
      expect(app.activities).toEqual([
        expect.objectContaining({ organizationId: ORG }),
      ]);
    });

    it.each<[string, ReferralRewardStatus, Row, string]>([
      ['paid', GRANTED, {}, 'Referral reward settlement lease was lost'],
      [
        'cancelled',
        CANCELLED,
        { rewardCredits: 0 },
        'Referral reward cancellation lease was lost',
      ],
    ])(
      'leaves a reward someone else took over before it was %s',
      async (_name, status, columns, message) => {
        const reward = seedDueReward(columns);
        const theirs = { lockedAt: later(DAY), status: PROCESSING };
        onFirst(writesStatus(status), () => Object.assign(reward, theirs));
        await service.settleDueRewards();
        expect(reward).toMatchObject(theirs);
        expect(app.activities).toEqual([]);
        expect(app.logged).toContainEqual([
          'Referral reward settlement failed',
          { error: new Error(message), rewardId: reward.id },
        ]);
      },
    );

    it('takes up a payout that stopped halfway more than ten minutes ago', async () => {
      const referral = app.seedReferral(app.seedCode());
      const lockedAt = later(-10 * MINUTE - 1);
      const stopped = app.seedReward(referral, {
        lockedAt,
        nextAttemptAt: later(DAY),
        status: PROCESSING,
      });
      const refunding = app.seedReward(referral, { lockedAt });
      const reversed = app.seedReward(referral, { lockedAt, status: REVERSED });
      const deleted = app.seedReward(referral, {
        isDeleted: true,
        lockedAt,
        status: PROCESSING,
      });
      await service.settleDueRewards();

      expect([stopped.status, refunding.status]).toEqual([GRANTED, GRANTED]);
      expect(reversed).toMatchObject({ lockedAt: null, status: REVERSED });
      expect(deleted).toMatchObject({ lockedAt, status: PROCESSING });
      expect(app.wallet.balance).toBe(2_100);
    });

    it('says why a payout that stopped halfway waits again', async () => {
      const reward = seedDueReward({
        lockedAt: later(-DAY),
        status: PROCESSING,
      });
      onFirst(
        (statement) => statement === 'referralReward.findMany',
        () => {
          throw new Error('Database is down');
        },
      );
      await expect(service.settleDueRewards()).rejects.toThrow(
        'Database is down',
      );
      expect(reward).toMatchObject({
        failureReason: 'Settlement lease expired',
        lockedAt: null,
        nextAttemptAt: NOW,
        status: FAILED,
      });
    });

    it('pays nothing without organization billing', async () => {
      const reward = seedDueReward();
      useCommunityMode();
      await service.settleDueRewards();
      expect(reward).toMatchObject({ attemptCount: 0, status: PENDING });
      expect(app.wallet.balance).toBe(100);
    });
  });

  describe('taking rewards back', () => {
    const refund = (
      refundedAmountCents: number,
      disputed = false,
      currency = 'usd',
    ) =>
      service.applyPaymentReversal({
        currency,
        disputed,
        refundedAmountCents,
        stripePaymentIntentId: 'pi-1',
      });
    const debits = () =>
      app
        .entries()
        .filter(({ category }) => category === CreditTransactionCategory.DEDUCT)
        .map(({ amount }) => amount);
    /** A reward of 1,000 credits, already in the wallet. */
    const payReward = async (columns: Row = {}) => {
      const reward = seedDueReward(columns);
      await service.settleDueRewards();
      expect(app.wallet.balance).toBe(1_100);
      return reward;
    };

    it('shrinks a reward that still waits', async () => {
      const reward = seedDueReward({ status: FAILED });
      await refund(2_505);
      expect(reward).toMatchObject({
        cancelledAt: null,
        lockedAt: null,
        refundedAmountCents: 2_505,
        rewardCredits: 749,
        status: PENDING,
      });
      await service.settleDueRewards();
      expect(app.wallet.balance).toBe(849);
    });

    it('cancels a waiting reward when the whole payment is refunded', async () => {
      const reward = seedDueReward();
      await refund(10_000);
      expect(reward).toMatchObject({
        cancelledAt: NOW,
        lockedAt: null,
        refundedAmountCents: 10_000,
        rewardCredits: 0,
        status: CANCELLED,
      });
      await service.settleDueRewards();
      expect(app.wallet.balance).toBe(100);
    });

    it('takes back only what each further refund adds', async () => {
      const reward = await payReward();
      await refund(2_500);
      expect(app.wallet.balance).toBe(850);
      expect(reward).toMatchObject({
        lockedAt: null,
        refundedAmountCents: 2_500,
        reversedAt: null,
        reversedCredits: 250,
        status: GRANTED,
      });

      await refund(2_500);
      await refund(1_000);
      expect(app.wallet.balance).toBe(850);
      expect(reward.refundedAmountCents).toBe(2_500);

      const now = new Date();
      await refund(10_000);
      expect(app.wallet.balance).toBe(100);
      expect(debits()).toEqual([250, 750]);
      expect(reward).toMatchObject({
        reversedAt: new Date(now.getTime() + 1_000),
        reversedCredits: 1_000,
        rewardCredits: 1_000,
        status: REVERSED,
      });
    });

    it('takes back the same share of a payment refunded in euros', async () => {
      const reward = await payReward();
      await refund(2_250, false, 'eur');
      expect(app.wallet.balance).toBe(850);
      await refund(9_000, false, 'eur');
      expect(app.wallet.balance).toBe(100);
      expect(reward).toMatchObject({ status: REVERSED });
    });

    it('books what it takes back as a reversal of the reward', async () => {
      const reward = await payReward();
      await refund(2_500);
      expect(app.rows('creditTransaction')[1]).toMatchObject({
        actorUserId: MEMBER,
        amount: 250,
        billingAccountId: ACCOUNT,
        description: 'Affiliate reward reversal',
        idempotencyKey: `referral-reward-reversal:${reward.id}:2500`,
        metadata: {
          referralRewardId: reward.id,
          refundedAmountCents: 2_500,
          stripePaymentIntentId: 'pi-1',
        },
        organizationId: ORG,
        referenceId: `${reward.id}:2500`,
        referenceType: 'referral-reward-reversal',
        source: ActivitySource.REFERRAL,
      });
    });

    it('takes back everything on a dispute, whatever its amount', async () => {
      const reward = await payReward();
      await refund(1, true);
      expect(app.wallet.balance).toBe(100);
      expect(reward).toMatchObject({
        refundedAmountCents: 10_000,
        status: REVERSED,
      });
    });

    it('leaves the tax out of a refund', async () => {
      const reward = await payReward({ grossAmountCents: 12_000 });
      await refund(6_000);
      expect(app.wallet.balance).toBe(600);
      expect(reward.refundedAmountCents).toBe(5_000);
      await refund(6_001);
      expect(reward.refundedAmountCents).toBe(5_001);
    });

    it.each([
      ['more than was paid', 99_000, 100, 10_000, [1_000]],
      ['less than nothing', -500, 1_100, 0, []],
    ])(
      'bounds a refund of %s',
      async (_name, cents, balance, refunded, taken) => {
        const reward = await payReward();
        await refund(cents);
        expect(app.wallet.balance).toBe(balance);
        expect(reward.refundedAmountCents).toBe(refunded);
        expect(debits()).toEqual(taken);
      },
    );

    it('survives a reward without a gross price', async () => {
      const reward = seedDueReward({ grossAmountCents: 0 });
      await refund(0);
      expect(reward).toMatchObject({ rewardCredits: 1_000, status: PENDING });
      await refund(1);
      expect(reward.status).toBe(CANCELLED);
    });

    it.each([
      [400, -600],
      [-50, -1_050],
    ])('takes a spent reward from a wallet of %i', async (balance, left) => {
      await payReward();
      app.wallet.balance = balance;
      await refund(10_000);
      expect(app.wallet.balance).toBe(left);
    });

    it('takes it from the organization that was paid', async () => {
      const reward = seedDueReward();
      const [first] = app.rows('organization');
      Object.assign(first, { isDeleted: true });
      await service.settleDueRewards();
      await refund(10_000);
      expect(reward.status).toBe(REVERSED);
      expect(app.entries().map((entry) => entry.organizationId)).toEqual([
        SISTER_ORG,
        SISTER_ORG,
      ]);
    });

    it('takes it from the organization of the code when the payout is not on record', async () => {
      seedDueReward({ grantedAt: OLD, status: GRANTED });
      await refund(5_000);
      expect(app.entries()).toEqual([
        expect.objectContaining({ amount: 500, organizationId: ORG }),
      ]);
    });

    it('changes every reward of the payment and no other', async () => {
      const referral = app.seedReferral(app.seedCode());
      const payment = { stripePaymentIntentId: 'pi-1' };
      const rewards = [
        app.seedReward(referral, payment),
        app.seedReward(referral, payment),
        app.seedReward(referral, { ...payment, isDeleted: true }),
        app.seedReward(referral, { stripePaymentIntentId: 'pi-9' }),
      ];
      await refund(10_000);
      expect(rewards.map(({ status }) => status)).toEqual([
        CANCELLED,
        CANCELLED,
        PENDING,
        PENDING,
      ]);
    });

    it.each<[string, Row]>([
      ['is being paid', { status: PROCESSING }],
      ['is being changed', { lockedAt: NOW }],
    ])(
      'asks Stripe to send it again while the reward %s',
      async (_name, columns) => {
        const reward = seedDueReward(columns);
        const before = structuredClone(reward);
        await expect(refund(10_000)).rejects.toThrow(
          `Referral reward ${reward.id} changed state; retry payment reversal`,
        );
        expect(reward).toEqual(before);
      },
    );

    it('does not take credits twice when only the last step had failed', async () => {
      const reward = await payReward();
      onFirst(writesStatus(REVERSED), () => {
        throw new Error('Database is down');
      });
      await expect(refund(10_000)).rejects.toMatchObject({
        cause: new Error('Database is down'),
        message: `Referral reward ${reward.id} reversal failed`,
      });
      expect(reward).toMatchObject({ lockedAt: null, status: GRANTED });

      await refund(10_000);
      expect(debits()).toEqual([1_000]);
      expect(app.wallet.balance).toBe(100);
      expect(reward.status).toBe(REVERSED);
    });

    it.each<[string, string, Row]>([
      ['read', 'referralReward.findFirst', {}],
      ['a waiting reward changed', CANCELLED, {}],
      ['a paid reward changed', REVERSED, { grantedAt: OLD, status: GRANTED }],
    ])(
      'fails when someone else took over before it was %s',
      async (_name, step, columns) => {
        const reward = seedDueReward(columns);
        const theirs = later(DAY);
        onFirst(
          (statement, args) =>
            statement === step || (args.data as Row)?.status === step,
          () => Object.assign(reward, { lockedAt: theirs }),
        );
        await expect(refund(10_000)).rejects.toMatchObject({
          cause: new Error(`Referral reward ${reward.id} lease was lost`),
        });
        expect(reward.lockedAt).toEqual(theirs);
      },
    );

    it('changes nothing without organization billing', async () => {
      const reward = seedDueReward();
      useCommunityMode();
      await refund(10_000);
      expect(reward.status).toBe(PENDING);
    });
  });

  describe('the overview of a member', () => {
    it('gives a first visitor a random primary code and shows the terms', async () => {
      const program = await service.getMine(REFERRER);
      const [stored, ...others] = app.rows('referralCode');
      expect(others).toEqual([]);
      expect(stored).toMatchObject({
        isPrimary: true,
        ownerUserId: MEMBER,
        rewardBillingAccountId: ACCOUNT,
        rewardOrganizationId: ORG,
      });
      expect(stored.code).toMatch(RANDOM_CODE);
      const shareUrl = `https://app.example.test/sign-up?ref=${stored.code}`;
      const base = {
        convertedCount: 0,
        createdAt: NOW.toISOString(),
        earnedCredits: 0,
        id: stored.id,
        isDeleted: false,
        pendingCredits: 0,
        referralCount: 0,
        shareUrl,
        updatedAt: NOW.toISOString(),
      };
      expect(program).toEqual({
        ...base,
        code: stored.code,
        codes: [
          {
            ...base,
            brandId: null,
            brandLabel: null,
            brandSlug: null,
            code: stored.code,
            isActive: true,
            isPrimary: true,
          },
        ],
        recentRewards: [],
        reversedCredits: 0,
        rewardRatePercent: 10,
        rewardWindowMonths: 12,
        settlementDelayDays: 7,
      });

      await expect(service.getMine(REFERRER)).resolves.toEqual(program);
      expect(app.rows('referralCode')).toHaveLength(1);
    });

    it.each([
      ['https://app.example.test/', 'https://app.example.test/sign-up?ref='],
      [undefined, '/sign-up?ref='],
    ])('builds links on the address %s', async (address, start) => {
      app.settings.GENFEEDAI_APP_URL = address;
      const { code, shareUrl } = await service.getMine(REFERRER);
      expect(shareUrl).toBe(`${start}${code}`);
    });

    it('adds up sign-ups and credits per code and over all codes', async () => {
      Object.assign(app.rows('brand')[0], { label: 'Acme', slug: 'acme' });
      const primary = app.seedCode({
        code: 'primary',
        createdAt: OLD,
        isPrimary: true,
      });
      const newer = app.seedCode({ code: 'newer', isActive: false });
      const older = app.seedCode({
        brandId: BRAND,
        code: 'older',
        createdAt: OLDER,
      });
      app.seedCode({ code: 'deleted', isDeleted: true });
      const foreign = app.seedCode({ code: 'foreign', ownerUserId: 'user-9' });
      const elsewhere = app.seedCode({
        code: 'elsewhere',
        rewardBillingAccountId: 'account-9',
      });
      const signUp = (code: Row, account: string, columns: Row = {}) =>
        app.seedReferral(code, {
          referredBillingAccountId: account,
          ...columns,
        });
      const [a, b, c, d] = ['a', 'b', 'c', 'd'].map((name, index) =>
        signUp([primary, primary, primary, older][index], name),
      );
      const e = signUp(primary, 'e');
      const f = signUp(primary, 'f', { isDeleted: true });
      for (const [index, code] of [foreign, elsewhere].entries())
        app.seedReward(signUp(code, `x${index}`), { status: GRANTED });
      const earn = (referral: Row, status: string, columns: Row = {}) =>
        app.seedReward(referral, { status, ...columns });
      earn(a, PENDING, { rewardCredits: 1 });
      earn(a, PROCESSING, { rewardCredits: 2 });
      earn(b, FAILED, { rewardCredits: 4 });
      earn(b, GRANTED, { reversedCredits: 3, rewardCredits: 100 });
      earn(b, GRANTED, { isDeleted: true, rewardCredits: 5_000 });
      earn(c, CANCELLED, { rewardCredits: 9_000 });
      earn(d, REVERSED, { reversedCredits: 50, rewardCredits: 50 });
      earn(c, GRANTED, { isDeleted: true });
      earn(e, GRANTED, { rewardCredits: 20 });
      earn(f, GRANTED, { rewardCredits: 30 });

      const program = await service.getMine(REFERRER);
      expect(program).toMatchObject({
        code: 'primary',
        convertedCount: 4,
        earnedCredits: 147,
        pendingCredits: 7,
        referralCount: 5,
        reversedCredits: 53,
      });
      const summary = {
        convertedCount: 0,
        earnedCredits: 0,
        pendingCredits: 0,
        referralCount: 0,
      };
      expect(program.codes).toEqual([
        expect.objectContaining({
          code: 'primary',
          convertedCount: 3,
          earnedCredits: 147,
          pendingCredits: 7,
          referralCount: 4,
        }),
        expect.objectContaining({
          ...summary,
          brandId: BRAND,
          brandLabel: 'Acme',
          brandSlug: 'acme',
          code: older.code,
          convertedCount: 1,
          isPrimary: false,
          referralCount: 1,
          shareUrl: 'https://app.example.test/sign-up?ref=older',
        }),
        expect.objectContaining({
          ...summary,
          code: newer.code,
          isActive: false,
        }),
      ]);
    });

    it('lists the latest rewards without the purchase behind them', async () => {
      const referral = app.seedReferral(app.seedCode());
      for (let day = 1; day <= 101; day += 1)
        app.seedReward(referral, {
          createdAt: later(-day * DAY),
          rewardCredits: day,
        });
      app.seedReward(referral, { isDeleted: true });
      const reversed = app.seedReward(referral, {
        cancelledAt: later(1),
        grantedAt: later(2),
        reversedAt: later(3),
        reversedCredits: 40,
        status: REVERSED,
      });

      const { recentRewards } = await service.getMine(REFERRER);
      expect(recentRewards).toHaveLength(20);
      expect(recentRewards[0]).toEqual({
        cancelledAt: later(1).toISOString(),
        createdAt: NOW.toISOString(),
        eligibleAt: NOW.toISOString(),
        grantedAt: later(2).toISOString(),
        id: reversed.id,
        isDeleted: false,
        reversedAt: later(3).toISOString(),
        reversedCredits: 40,
        rewardCredits: 1_000,
        status: REVERSED,
        updatedAt: NOW.toISOString(),
      });
      expect(recentRewards[1]).toMatchObject({
        cancelledAt: null,
        grantedAt: null,
        reversedAt: null,
        rewardCredits: 1,
      });
      const mine = await service.listMyRewards(REFERRER);
      expect(mine).toHaveLength(100);
      expect(mine.slice(0, 20)).toEqual(recentRewards);
    });

    it('lists no rewards of others', async () => {
      await expect(service.listMyRewards(REFERRER)).resolves.toEqual([]);
      const foreign = app.seedCode({ ownerUserId: 'user-9' });
      app.seedReward(app.seedReferral(foreign));
      app.seedCode({ code: 'mine' });
      await expect(service.listMyRewards(REFERRER)).resolves.toEqual([]);
      await expect(
        service.listMyRewards({ ...REFERRER, userId: 'user-9' }),
      ).rejects.toThrow('Billing account membership required');
    });

    it('brings back a deleted primary code for the organization that asks', async () => {
      const code = app.seedCode({
        isActive: false,
        isDeleted: true,
        isPrimary: true,
      });
      const program = await service.getMine({
        ...REFERRER,
        organizationId: SISTER_ORG,
      });
      expect(program.code).toBe(CODE);
      expect(app.rows('referralCode')).toHaveLength(1);
      expect(code).toMatchObject({
        isActive: true,
        isDeleted: false,
        rewardOrganizationId: SISTER_ORG,
      });
    });

    it.each([
      [{ isDeleted: false }],
      [
        {
          isActive: false,
          isDeleted: true,
          rewardOrganizationId: SISTER_ORG,
        },
      ],
    ])(
      'uses the primary code a second request made first (%o)',
      async (columns) => {
        const others = seedOtherCodes();
        onFirst(
          (statement) => statement === 'referralCode.create',
          () => app.seedCode({ ...columns, isPrimary: true }),
        );
        const { code } = await service.getMine(REFERRER);
        expect(code).toBe(CODE);
        expect(app.rows('referralCode')).toEqual([
          ...others,
          expect.objectContaining({
            code: CODE,
            isActive: true,
            isDeleted: false,
            rewardOrganizationId: ORG,
          }),
        ]);
      },
    );

    it('makes a primary code next to all other codes', async () => {
      const others = seedOtherCodes();
      const { code } = await service.getMine(REFERRER);
      expect(code).toMatch(RANDOM_CODE);
      expect(app.rows('referralCode')).toHaveLength(others.length + 1);
    });

    it('draws another random code when one is taken', async () => {
      const taken: unknown[] = [];
      app.world.onQuery = (statement, args) => {
        if (statement !== 'referralCode.create' || taken.length === 4) return;
        const { code } = args.data as Row;
        taken.push(code);
        app.seedCode({ code, ownerUserId: 'user-9' });
      };
      const { code } = await service.getMine(REFERRER);
      expect(code).toMatch(RANDOM_CODE);
      expect(taken).toHaveLength(4);
      expect(taken).not.toContain(code);
    });
  });

  describe.each<[string, () => Promise<unknown>]>([
    ['a primary code', () => service.getMine(REFERRER)],
    [
      'another random code',
      () => {
        app.seedCode({ code: 'primary', isPrimary: true });
        return service.createCode(REFERRER, {});
      },
    ],
  ])('without %s', (_name, ask) => {
    it.each([
      [
        'gives up after five taken codes',
        uniqueViolation(),
        'Could not allocate a referral code',
        5,
      ],
      [
        'stops at any other failure',
        new Error('Database is down'),
        'Database is down',
        1,
      ],
    ])('%s', async (_title, error, message, attempts) => {
      let made = 0;
      app.world.onQuery = (statement) => {
        if (statement !== 'referralCode.create') return;
        made += 1;
        throw error;
      };
      await expect(ask()).rejects.toThrow(message);
      expect(made).toBe(attempts);
    });
  });

  describe('adding and pausing codes', () => {
    const create = (input: { brandId?: string; code?: string }) =>
      service.createCode(REFERRER, input);

    beforeEach(() => {
      app.seedCode({ code: 'primary', isPrimary: true });
      Object.assign(app.rows('brand')[0], { label: 'Acme', slug: 'acme' });
    });

    it('stores the code the owner names, in lower case', async () => {
      const code = await create({ code: ' Shayla ' });
      expect(code).toEqual({
        brandId: null,
        brandLabel: null,
        brandSlug: null,
        code: 'shayla',
        convertedCount: 0,
        createdAt: NOW.toISOString(),
        earnedCredits: 0,
        id: app.rows('referralCode')[1].id,
        isActive: true,
        isDeleted: false,
        isPrimary: false,
        pendingCredits: 0,
        referralCount: 0,
        shareUrl: 'https://app.example.test/sign-up?ref=shayla',
        updatedAt: NOW.toISOString(),
      });
      expect(app.rows('referralCode')[1]).toMatchObject({
        brandId: null,
        isPrimary: false,
        ownerUserId: MEMBER,
        rewardBillingAccountId: ACCOUNT,
        rewardOrganizationId: ORG,
      });
      await expect(service.claim(NEWCOMER, 'shayla')).resolves.toMatchObject({
        isAccepted: true,
      });
    });

    it('makes the primary code first for someone without one', async () => {
      Object.assign(app.rows('referralCode')[0], { ownerUserId: 'user-9' });
      await create({ code: 'shayla' });
      expect(
        app.rows('referralCode').map(({ isPrimary }) => isPrimary),
      ).toEqual([true, true, false]);
    });

    it.each([
      [{ brandId: BRAND }, 'acme'],
      [{ brandId: BRAND, code: '  ' }, 'acme'],
      [{ brandId: BRAND, code: 'spring' }, 'spring'],
    ])('shares %o for the brand as %s', async (input, code) => {
      await expect(create(input)).resolves.toMatchObject({
        brandId: BRAND,
        brandLabel: 'Acme',
        brandSlug: 'acme',
        code,
      });
      expect(app.rows('referralCode')[1]).toMatchObject({
        brandId: BRAND,
        code,
      });
    });

    it('draws a random code when neither a name nor a brand is given', async () => {
      const { code } = await create({});
      expect(code).toMatch(RANDOM_CODE);
      expect(app.rows('referralCode')[1]).toMatchObject({
        brandId: null,
        code,
      });
    });

    it.each<[string, { brandId?: string; code?: string }, Row, string]>([
      ['a reserved word', { code: 'Admin' }, {}, 'That code is reserved.'],
      [
        'a name with other characters',
        { code: 'no spaces' },
        {},
        'Use 3 to 32 lowercase letters, numbers or hyphens.',
      ],
      [
        'a handle that is not a code',
        { brandId: BRAND },
        { slug: 'a_b' },
        'This brand handle cannot be used as a code. Enter a code instead.',
      ],
      ['a taken code', { code: 'primary' }, {}, 'That code is already taken.'],
      [
        'a brand of another organization',
        { brandId: BRAND, code: 'spring' },
        { organizationId: SISTER_ORG },
        `Brand with identifier '${BRAND}' not found`,
      ],
      [
        'a deleted brand',
        { brandId: BRAND, code: 'spring' },
        { isDeleted: true },
        `Brand with identifier '${BRAND}' not found`,
      ],
      [
        'an unknown brand',
        { brandId: 'x' },
        {},
        "Brand with identifier 'x' not found",
      ],
    ])('refuses %s', async (_name, input, brand, message) => {
      Object.assign(app.rows('brand')[0], brand);
      await expect(create(input)).rejects.toMatchObject(
        message.startsWith('Brand')
          ? { response: expect.objectContaining({ detail: message }) }
          : { message },
      );
      expect(app.rows('referralCode')).toHaveLength(1);
    });

    it('fails when a named code cannot be stored', async () => {
      onFirst(
        (statement) => statement === 'referralCode.create',
        () => {
          throw new Error('Database is down');
        },
      );
      await expect(create({ code: 'shayla' })).rejects.toThrow(
        'Database is down',
      );
    });

    it('stops at 25 codes per member, whichever brand they are for', async () => {
      app.seedCode({ code: 'other', ownerUserId: 'user-9' });
      app.seedCode({ code: 'far', rewardBillingAccountId: 'account-9' });
      app.seedCode({ code: 'gone', isDeleted: true });
      for (let count = 2; count < 24; count += 1)
        app.seedCode({ code: `code-${count}` });
      const limits: unknown[] = [];
      app.world.onQuery = (statement) => {
        if (statement === 'referralCode.count') limits.push(getBrandLimit());
      };
      await runWithBrandLimit([BRAND], () => create({ code: 'last' }));
      expect(limits).toEqual([undefined]);
      await expect(create({ code: 'too-many' })).rejects.toThrow(
        'You can hold up to 25 affiliate codes.',
      );
    });

    it('pauses a code for new sign-ups and takes it up again', async () => {
      const { id } = await create({ code: 'shayla' });
      const claim = () => service.claim(NEWCOMER, 'shayla');
      await expect(service.setCodeActive(REFERRER, id, false)).resolves.toEqual(
        { id, isActive: false },
      );
      await expect(claim()).resolves.toMatchObject({
        status: ReferralClaimStatus.INVALID,
      });
      await expect(service.setCodeActive(REFERRER, id, true)).resolves.toEqual({
        id,
        isActive: true,
      });
      await expect(claim()).resolves.toMatchObject({ isAccepted: true });
    });

    it('keeps the primary code on', async () => {
      const [primary] = app.rows('referralCode');
      const id = String(primary.id);
      await expect(service.setCodeActive(REFERRER, id, false)).rejects.toThrow(
        'The primary affiliate code cannot be turned off.',
      );
      expect(primary.isActive).toBe(true);
      primary.isActive = false;
      await service.setCodeActive(REFERRER, id, true);
      expect(primary.isActive).toBe(true);
    });

    it.each<[string, Row]>([
      ['another member', { ownerUserId: 'user-9' }],
      ['another account', { rewardBillingAccountId: 'account-9' }],
      ['the past', { isDeleted: true }],
    ])('does not change a code of %s', async (_name, columns) => {
      const code = app.seedCode(columns);
      await expect(
        service.setCodeActive(REFERRER, String(code.id), false),
      ).rejects.toMatchObject({
        response: expect.objectContaining({
          detail: `Affiliate code with identifier '${code.id}' not found`,
        }),
      });
      expect(code.isActive).toBe(true);
    });
  });

  describe('the code on a public profile', () => {
    const find = (userId?: string | null) =>
      service.findPublicCode({ organizationId: ORG, userId });

    it('prefers the primary code of the profile owner', async () => {
      app.seedCode({ code: 'older', createdAt: OLDER, ownerUserId: 'user-9' });
      app.seedCode({ code: 'named', createdAt: OLD });
      app.seedCode({ code: 'primary', isPrimary: true });
      await expect(find(MEMBER)).resolves.toBe('primary');
    });

    it('falls back to the oldest code of the owner, then of the organization', async () => {
      app.seedCode({ code: 'newer' });
      app.seedCode({ code: 'older', createdAt: OLD });
      app.seedCode({ code: 'oldest', createdAt: OLDER, ownerUserId: 'user-9' });
      await expect(find(MEMBER)).resolves.toBe('older');
      await expect(find('user-8')).resolves.toBe('oldest');
      await expect(find(null)).resolves.toBe('oldest');
      app.seedCode({ code: 'main', isPrimary: true, ownerUserId: 'user-7' });
      await expect(find()).resolves.toBe('main');
    });

    it('shows no code that is paused, deleted or of another organization', async () => {
      app.seedCode({ code: 'paused', isActive: false });
      app.seedCode({ code: 'deleted', isDeleted: true });
      app.seedCode({ code: 'elsewhere', rewardOrganizationId: SISTER_ORG });
      await expect(find()).resolves.toBeNull();
      expect(app.rows('referralCode')).toHaveLength(3);
    });

    it('gives an owner without a primary code one', async () => {
      const others = seedOtherCodes({ isActive: false });
      const code = await find(MEMBER);
      expect(app.rows('referralCode')).toEqual([
        ...others,
        expect.objectContaining({ code, isPrimary: true, ownerUserId: MEMBER }),
      ]);
    });

    it.each([{ isActive: false }, { isActive: false, isDeleted: true }])(
      'leaves a primary code as the owner left it (%o)',
      async (columns) => {
        const code = app.seedCode({ ...columns, isPrimary: true });
        await expect(find(MEMBER)).resolves.toBeNull();
        expect(code).toMatchObject(columns);
      },
    );

    it('does not show a primary code that was paused meanwhile', async () => {
      onFirst(
        (statement) => statement === 'referralCode.create',
        () => app.seedCode({ isActive: false, isPrimary: true }),
      );
      await expect(find(MEMBER)).resolves.toBeNull();
    });

    it('gives none to an owner outside the billing account', async () => {
      await expect(find('user-9')).resolves.toBeNull();
      expect(app.rows('referralCode')).toEqual([]);
    });

    it('fails when the account cannot be read', async () => {
      onFirst(
        (statement) => statement === 'billingAccount.findFirst',
        () => {
          throw new Error('Database is down');
        },
      );
      await expect(find(MEMBER)).rejects.toThrow('Database is down');
    });

    it('shows none without organization billing', async () => {
      app.seedCode();
      useCommunityMode();
      await expect(find(MEMBER)).resolves.toBeNull();
    });
  });

  describe('the reward list of administrators', () => {
    let referral: Row;

    beforeEach(() => {
      referral = app.seedReferral(app.seedCode());
    });

    it('shows who paid, who is rewarded and what went wrong', async () => {
      const reward = app.seedReward(referral, {
        attemptCount: 3,
        failureReason: 'Database is down',
        netAmountCents: 8_000,
        refundedAmountCents: 500,
        status: FAILED,
      });
      app.seedReward(referral, { isDeleted: true });
      await expect(service.listAdmin({})).resolves.toEqual({
        docs: [
          {
            attemptCount: 3,
            cancelledAt: null,
            createdAt: NOW.toISOString(),
            eligibleAt: NOW.toISOString(),
            failureReason: 'Database is down',
            grantedAt: null,
            grossAmountCents: 10_000,
            id: reward.id,
            isDeleted: false,
            netAmountCents: 8_000,
            purchasedCredits: 20_000,
            referralId: referral.id,
            referredBillingAccountId: REFERRED,
            referredOrganizationId: REFERRED_ORG,
            referrerBillingAccountId: ACCOUNT,
            referrerOrganizationId: ORG,
            refundedAmountCents: 500,
            reversedAt: null,
            reversedCredits: 0,
            rewardCredits: 1_000,
            status: FAILED,
            stripeCheckoutSessionId: 'cs-1',
            stripePaymentIntentId: 'pi-1',
            updatedAt: NOW.toISOString(),
          },
        ],
        total: 1,
      });
    });

    it('filters, searches and sorts', async () => {
      const other = app.seedReferral(app.seedCode({ code: 'other' }), {
        referredBillingAccountId: 'account-7',
        referredOrganizationId: 'org-7',
        referrerBillingAccountId: 'account-8',
        referrerOrganizationId: 'org-8',
      });
      app.seedReward(referral, {
        id: 'first',
        netAmountCents: 5,
        status: FAILED,
        failureReason: 'Timed out',
      });
      app.seedReward(other, {
        createdAt: OLD,
        id: 'second',
        netAmountCents: 7,
      });
      const ids = async (input: Parameters<typeof service.listAdmin>[0]) => {
        const { docs, total } = await service.listAdmin(input);
        expect(total).toBe(docs.length);
        return docs.map(({ id }) => id);
      };

      await expect(ids({})).resolves.toEqual(['first', 'second']);
      await expect(ids({ sort: 'netAmountCents: -1' })).resolves.toEqual([
        'second',
        'first',
      ]);
      await expect(ids({ status: FAILED })).resolves.toEqual(['first']);
      for (const search of ['FIRST', 'cs-1', 'pi-1', 'timed'])
        await expect(ids({ search })).resolves.toEqual(['first']);
      for (const search of ['account-7', 'org-7', 'account-8', 'org-8'])
        await expect(ids({ search })).resolves.toEqual(['second']);
      await expect(ids({ search: 'org-7', status: FAILED })).resolves.toEqual(
        [],
      );
    });

    it('pages through the list within bounds', async () => {
      for (let day = 0; day < 101; day += 1)
        app.seedReward(referral, {
          createdAt: later(-day * DAY),
          rewardCredits: day,
        });
      const page = async (input: { limit?: number; page?: number }) => {
        const { docs, total } = await service.listAdmin(input);
        expect(total).toBe(101);
        return [docs[0]?.rewardCredits, docs.length];
      };
      await expect(page({})).resolves.toEqual([0, 50]);
      await expect(page({ page: 3 })).resolves.toEqual([100, 1]);
      await expect(page({ limit: 10, page: 2 })).resolves.toEqual([10, 10]);
      await expect(page({ limit: 1_000 })).resolves.toEqual([0, 100]);
      await expect(page({ limit: 0, page: 0 })).resolves.toEqual([0, 1]);
      await expect(page({ limit: 1.5, page: Number.NaN })).resolves.toEqual([
        0, 50,
      ]);
    });

    it('never skips further than the database can count', async () => {
      const skips: unknown[] = [];
      app.world.onQuery = (statement, args) => {
        if (statement === 'referralReward.findMany') skips.push(args.skip);
      };
      await service.listAdmin({ limit: 100, page: Number.MAX_SAFE_INTEGER });
      expect(skips).toEqual([99_999_900]);
    });
  });
});
