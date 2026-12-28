import { BillingAccountsService } from '@api/collections/billing-accounts/services/billing-accounts.service';
import {
  ACCOUNT,
  createCreditsWorld,
  MEMBER,
  NOW,
  ORG,
} from '@api/collections/credits/services/credits.world.testing';
import { ReferralsService } from '@api/collections/referrals/services/referrals.service';
import type { ActivityRecorderService } from '@api/services/activity-recording/activity-recorder.service';
import type { Row } from '@api/shared/testing/in-memory-tables';
import {
  BillingAccountOrganizationStatus,
  ReferralRewardStatus,
  ReferralStatus,
} from '@genfeedai/contracts';
import type { ConfigService } from '@libs/config/config.service';

/** The account that signed up through a code, with two organizations. */
export const REFERRED = 'account-2';
export const REFERRED_ORG = 'org-3';
export const REFERRED_SISTER_ORG = 'org-4';
export const REFERRED_MEMBER = 'user-2';
/** The code that brought them, owned by MEMBER of ACCOUNT. */
export const CODE = 'launch10';
export const DAY = 24 * 60 * 60 * 1000;

export const REFERRER = { organizationId: ORG, userId: MEMBER };
export const NEWCOMER = {
  organizationId: REFERRED_ORG,
  userId: REFERRED_MEMBER,
};

const code = { from: 'codeId', table: 'referralCode', to: 'id' } as const;

/** What the migrations say about the three referral tables. */
const REFERRAL_TABLES = {
  defaults: {
    referral: { status: ReferralStatus.ACTIVE },
    referralCode: { brandId: null, isActive: true, isPrimary: false },
    referralReward: {
      attemptCount: 0,
      cancelledAt: null,
      failureReason: null,
      grantedAt: null,
      grantTransactionId: null,
      lockedAt: null,
      refundedAmountCents: 0,
      reversedAt: null,
      reversedCredits: 0,
      status: ReferralRewardStatus.PENDING,
      stripePaymentIntentId: null,
    },
  },
  relations: {
    referral: {
      code,
      rewards: {
        from: 'id',
        isMany: true,
        table: 'referralReward',
        to: 'referralId',
      },
    },
    referralCode: { brand: { from: 'brandId', table: 'brand', to: 'id' } },
    referralReward: {
      grantTransaction: {
        from: 'grantTransactionId',
        table: 'creditTransaction',
        to: 'id',
      },
      referral: { from: 'referralId', table: 'referral', to: 'id' },
    },
  },
  unique: {
    referral: {
      columns: ['referredBillingAccountId'],
      where: { isDeleted: false },
    },
    referralCode: [
      { columns: ['code'] },
      {
        columns: ['ownerUserId', 'rewardBillingAccountId'],
        where: { isPrimary: true },
      },
    ],
    referralReward: [
      { columns: ['stripeCheckoutSessionId'] },
      { columns: ['grantTransactionId'] },
    ],
  },
} as const;

/**
 * The credits world with a second account that has not paid yet. Codes,
 * claims, rewards, the wallet and its ledger are the real services on
 * in-memory tables; the activity feed is a fake.
 */
export function createReferralsWorld() {
  const credits = createCreditsWorld(REFERRAL_TABLES);
  const { logger, prisma, rows, seed, service: creditsUtils } = credits;
  /** What the activity feed was told, oldest first. */
  const activities: Row[] = [];
  const settings: Row = { GENFEEDAI_APP_URL: 'https://app.example.test' };
  const hooks = {
    /** Runs before an activity is recorded; throw to make the feed fail. */
    onActivity: (): void => {},
  };

  seed('billingAccountMember', { billingAccountId: ACCOUNT, userId: MEMBER });
  seed('billingAccount', { id: REFERRED });
  seed('billingAccountMember', {
    billingAccountId: REFERRED,
    userId: REFERRED_MEMBER,
  });
  for (const id of [REFERRED_ORG, REFERRED_SISTER_ORG]) {
    seed('organization', { billingAccountId: REFERRED, id });
    seed('billingAccountOrganization', {
      billingAccountId: REFERRED,
      organizationId: id,
      status: BillingAccountOrganizationStatus.LINKED,
    });
  }

  const service = new ReferralsService(
    prisma,
    new BillingAccountsService(prisma, logger),
    creditsUtils,
    { get: (name: string) => settings[name] } as unknown as ConfigService,
    logger,
    {
      record: async (activity: Row) => {
        hooks.onActivity();
        activities.push(activity);
      },
    } as unknown as ActivityRecorderService,
  );

  const seedCode = (columns: Row = {}): Row =>
    seed('referralCode', {
      code: CODE,
      ownerUserId: MEMBER,
      rewardBillingAccountId: ACCOUNT,
      rewardOrganizationId: ORG,
      ...columns,
    });
  /** A sign-up through a code; by default the newcomer's. */
  const seedReferral = (from: Row, columns: Row = {}): Row =>
    seed('referral', {
      codeId: from.id,
      referredBillingAccountId: REFERRED,
      referredOrganizationId: REFERRED_ORG,
      referrerBillingAccountId: ACCOUNT,
      referrerOrganizationId: ORG,
      rewardEndsAt: new Date(NOW.getTime() + 300 * DAY),
      ...columns,
    });
  let payments = 0;
  /** What one $100 purchase of the referred account earned; due by default. */
  const seedReward = (referral: Row, columns: Row = {}): Row => {
    payments += 1;
    return seed('referralReward', {
      eligibleAt: NOW,
      grossAmountCents: 10_000,
      netAmountCents: 10_000,
      nextAttemptAt: NOW,
      purchasedCredits: 20_000,
      referralCodeId: referral.codeId,
      referralId: referral.id,
      rewardCredits: 1_000,
      stripeCheckoutSessionId: `cs-${payments}`,
      stripePaymentIntentId: `pi-${payments}`,
      ...columns,
    });
  };

  return {
    ...credits,
    activities,
    /** The ledger rows the affiliate program wrote, oldest first. */
    entries: () =>
      rows('creditTransaction').map(
        ({ amount, category, description, organizationId }) => ({
          amount,
          category,
          description,
          organizationId,
        }),
      ),
    hooks,
    seedCode,
    seedReferral,
    seedReward,
    service,
    settings,
  };
}

export type ReferralsWorld = ReturnType<typeof createReferralsWorld>;
