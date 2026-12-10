import { isSelfHostedDeployment, usesMeteredCredits } from '@genfeedai/config';
import {
  ActivitySource,
  CreditTransactionCategory,
} from '@genfeedai/contracts';
import { resolveFreeTrialEndsAt } from '@genfeedai/contracts/constants';
import type { IFreeTrialState } from '@genfeedai/contracts/interfaces/billing';
import {
  BillingAccountOrganizationStatus,
  type Prisma,
  SubscriptionStatus,
} from '@genfeedai/prisma';
import { traced } from '@libs/tracing/traced';

type FreeTrialStateClient = Pick<Prisma.TransactionClient, 'organization'>;

/** Every Stripe-backed credit grant namespaces its ledger reference with this. */
const STRIPE_REFERENCE_PREFIX = 'stripe-';

/**
 * Ledger categories that put credits into a wallet: a one-off grant (`ADD`) or
 * a plan period (`RESET`). Debits (`DEDUCT`, `EXPIRE`, `BYOK_USAGE`) also store
 * a positive amount, and a `REFUND` returns spent credits rather than paying
 * for new ones, so a grant is never identified by its amount alone.
 */
const CREDIT_GRANT_CATEGORIES: readonly string[] = [
  CreditTransactionCategory.ADD,
  CreditTransactionCategory.RESET,
];

const FREE_TRIAL_NOT_APPLICABLE: Readonly<IFreeTrialState> = Object.freeze({
  isTrialExpired: false,
  trialEndsAt: null,
});

/**
 * The hosted free trial only exists where Genfeed meters credits for its own
 * customers. Self-hosted deployments (including licensed ones that meter) and
 * billing-off deployments never see it.
 */
export function isFreeTrialEnforced(): boolean {
  return usesMeteredCredits() && !isSelfHostedDeployment();
}

/** A credit grant someone paid for: Stripe-backed, or a PAYG pack. */
export function paidCreditGrantWhere(): Prisma.CreditTransactionWhereInput {
  return {
    amount: { gt: 0 },
    category: { in: [...CREDIT_GRANT_CATEGORIES] },
    isDeleted: false,
    OR: [
      { referenceType: { startsWith: STRIPE_REFERENCE_PREFIX } },
      { source: ActivitySource.PAY_AS_YOU_GO },
    ],
  };
}

/** The ledger source of a grant made through the admin credits endpoint. */
export const ADMIN_CREDIT_GRANT_SOURCE = 'admin-grant';

/**
 * Credits an operator granted on purpose: a superadmin comp
 * (`ActivitySource.SUPERADMIN`, or `admin-grant` from the admin credits
 * endpoint), proactive-onboarding seeding
 * and warm-up preparation or handoff grants
 * (`creditWarmupWallet`, reference type `warmup-account`). An operator comp
 * never expires, so it exempts the organization from the trial exactly like
 * a purchase.
 */
const OPERATOR_CREDIT_GRANT_SOURCES: readonly string[] = [
  ActivitySource.SUPERADMIN,
  ADMIN_CREDIT_GRANT_SOURCE,
  'proactive-onboarding',
  'warmup-handoff',
  'warmup-preparation',
];
const WARMUP_GRANT_REFERENCE_TYPE = 'warmup-account';

function operatorCreditGrantWhere(): Prisma.CreditTransactionWhereInput {
  return {
    amount: { gt: 0 },
    category: { in: [...CREDIT_GRANT_CATEGORIES] },
    isDeleted: false,
    OR: [
      { source: { in: [...OPERATOR_CREDIT_GRANT_SOURCES] } },
      { referenceType: WARMUP_GRANT_REFERENCE_TYPE },
    ],
  };
}

/** Any grant that takes an organization out of the trial: paid or comped. */
export function trialExemptingGrantWhere(): Prisma.CreditTransactionWhereInput {
  return { OR: [paidCreditGrantWhere(), operatorCreditGrantWhere()] };
}

/**
 * A subscription Stripe created and whose first payment went through (any
 * other status, so a lapsed payer still counts as having paid) or one that is
 * active or trialing right now. A subscription that is still `INCOMPLETE` is
 * waiting for its first payment, with or without a Stripe id, and is not a
 * payment yet.
 */
export function paidSubscriptionWhere(): Prisma.SubscriptionWhereInput {
  return {
    isDeleted: false,
    OR: [
      {
        status: { not: SubscriptionStatus.INCOMPLETE },
        stripeSubscriptionId: { not: null },
      },
      {
        status: {
          in: [SubscriptionStatus.ACTIVE, SubscriptionStatus.TRIALING],
        },
      },
    ],
  };
}

function trialSubjectSelect(organizationId: string) {
  return {
    billingAccount: {
      select: {
        creditTransactions: {
          select: { id: true },
          take: 1,
          where: trialExemptingGrantWhere(),
        },
        // Another organization on the same billing account shares the wallet,
        // so expiring "this" organization's credits would spend theirs.
        organizationLinks: {
          select: { id: true },
          take: 1,
          where: {
            isDeleted: false,
            organization: { isDeleted: false },
            organizationId: { not: organizationId },
            status: BillingAccountOrganizationStatus.LINKED,
          },
        },
        organizations: {
          select: { id: true },
          take: 1,
          where: { id: { not: organizationId }, isDeleted: false },
        },
        subscriptions: {
          select: { id: true },
          take: 1,
          where: paidSubscriptionWhere(),
        },
      },
    },
    createdAt: true,
    creditTransactions: {
      select: { id: true },
      take: 1,
      where: trialExemptingGrantWhere(),
    },
    isProactiveOnboarding: true,
    subscriptions: {
      select: { id: true },
      take: 1,
      where: paidSubscriptionWhere(),
    },
    user: {
      select: {
        userSubscription: {
          select: { isDeleted: true, status: true, stripeSubscriptionId: true },
        },
      },
    },
    warmupAccounts: {
      select: { id: true },
      take: 1,
      where: { isDeleted: false },
    },
  } satisfies Prisma.OrganizationSelect;
}

type TrialSubject = Prisma.OrganizationGetPayload<{
  select: ReturnType<typeof trialSubjectSelect>;
}>;

/** The user's own Stripe subscription, once its first payment has gone through. */
function hasPaidUserSubscription(
  userSubscription: TrialSubject['user']['userSubscription'],
): boolean {
  return Boolean(
    userSubscription &&
      !userSubscription.isDeleted &&
      userSubscription.stripeSubscriptionId &&
      userSubscription.status !== SubscriptionStatus.INCOMPLETE,
  );
}

/**
 * A Stripe subscription on the organization, its user or its billing account.
 * Unlike a shared wallet, a warm-up workspace or an operator comp, which an
 * operator can undo, this exemption holds, so callers may cache it.
 */
function hasSubscriptionExemption(organization: TrialSubject): boolean {
  return (
    organization.subscriptions.length > 0 ||
    hasPaidUserSubscription(organization.user.userSubscription) ||
    (organization.billingAccount?.subscriptions.length ?? 0) > 0
  );
}

function isExemptFromTrial(organization: TrialSubject): boolean {
  const account = organization.billingAccount;
  return (
    organization.isProactiveOnboarding ||
    organization.warmupAccounts.length > 0 ||
    organization.subscriptions.length > 0 ||
    organization.creditTransactions.length > 0 ||
    hasPaidUserSubscription(organization.user.userSubscription) ||
    Boolean(
      account &&
        (account.organizations.length > 0 ||
          account.organizationLinks.length > 0 ||
          account.subscriptions.length > 0 ||
          account.creditTransactions.length > 0),
    )
  );
}

export type FreeTrialReading = {
  /** The exemption rests on a subscription and is safe to cache. */
  isExemptionDurable: boolean;
  state: IFreeTrialState;
};

/**
 * Where an organization stands in the hosted free trial. One read; usable
 * inside a transaction. Shared by admission, the expiry sweep, the bootstrap
 * and the trial emails so they always agree on who is in the trial.
 */
export async function readFreeTrial(
  client: FreeTrialStateClient,
  organizationId: string,
  now: Date,
  rolloutAt: Date,
): Promise<FreeTrialReading> {
  if (!isFreeTrialEnforced() || !organizationId) {
    return { isExemptionDurable: false, state: FREE_TRIAL_NOT_APPLICABLE };
  }
  const organization = await client.organization.findFirst({
    select: trialSubjectSelect(organizationId),
    where: { id: organizationId, isDeleted: false },
  });
  if (!organization) {
    return { isExemptionDurable: false, state: FREE_TRIAL_NOT_APPLICABLE };
  }
  if (isExemptFromTrial(organization)) {
    return {
      isExemptionDurable: hasSubscriptionExemption(organization),
      state: FREE_TRIAL_NOT_APPLICABLE,
    };
  }
  const trialEndsAt = resolveFreeTrialEndsAt(organization.createdAt, rolloutAt);
  return {
    isExemptionDurable: false,
    state: {
      isTrialExpired: now.getTime() >= trialEndsAt.getTime(),
      trialEndsAt,
    },
  };
}

/**
 * Whether an organization never paid: the free-trial subject, read without a
 * trial window. Cloud has no free tier, so such an organization may run the
 * onboarding but neither publishes nor schedules. False where the trial does
 * not apply (self-hosted, billing off) and for every paid or comped
 * organization. One read; usable inside a transaction.
 */
export const readIsNeverPaid = traced(
  'readIsNeverPaid',
  async (
    client: FreeTrialStateClient,
    organizationId: string,
  ): Promise<boolean> => {
    if (!isFreeTrialEnforced() || !organizationId) {
      return false;
    }
    const organization = await client.organization.findFirst({
      select: trialSubjectSelect(organizationId),
      where: { id: organizationId, isDeleted: false },
    });
    return organization !== null && !isExemptFromTrial(organization);
  },
);

export async function readFreeTrialState(
  client: FreeTrialStateClient,
  organizationId: string,
  now: Date,
  rolloutAt: Date,
): Promise<IFreeTrialState> {
  return (await readFreeTrial(client, organizationId, now, rolloutAt)).state;
}
