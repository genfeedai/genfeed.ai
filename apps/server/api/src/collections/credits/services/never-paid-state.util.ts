import { isSelfHostedDeployment, usesMeteredCredits } from '@genfeedai/config';
import {
  ActivitySource,
  CreditTransactionCategory,
} from '@genfeedai/contracts';
import {
  BillingAccountOrganizationStatus,
  type Prisma,
  SubscriptionStatus,
} from '@genfeedai/prisma';
import { traced } from '@libs/tracing/traced';

type NeverPaidStateClient = Pick<Prisma.TransactionClient, 'organization'>;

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

/**
 * The paid start only exists where Genfeed meters credits for its own
 * customers. Self-hosted deployments (including licensed ones that meter) and
 * billing-off deployments never see it.
 */
export function isPaidStartEnforced(): boolean {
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
 * never expires, so it counts as a payment exactly like a purchase.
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

/** Any grant that takes an organization out of never-paid: paid or comped. */
function paidOrCompedGrantWhere(): Prisma.CreditTransactionWhereInput {
  return { OR: [paidCreditGrantWhere(), operatorCreditGrantWhere()] };
}

/**
 * A subscription Stripe created and whose first payment went through (any
 * other status, so a lapsed payer still counts as having paid) or one that is
 * active or trialing right now. A subscription that is still `INCOMPLETE` is
 * waiting for its first payment, with or without a Stripe id, and is not a
 * payment yet.
 */
function paidSubscriptionWhere(): Prisma.SubscriptionWhereInput {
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

function neverPaidSubjectSelect(organizationId: string) {
  return {
    billingAccount: {
      select: {
        creditTransactions: {
          select: { id: true },
          take: 1,
          where: paidOrCompedGrantWhere(),
        },
        // Another organization on the same billing account shares the wallet.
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
    creditTransactions: {
      select: { id: true },
      take: 1,
      where: paidOrCompedGrantWhere(),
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

type NeverPaidSubject = Prisma.OrganizationGetPayload<{
  select: ReturnType<typeof neverPaidSubjectSelect>;
}>;

/** The user's own Stripe subscription, once its first payment has gone through. */
function hasPaidUserSubscription(
  userSubscription: NeverPaidSubject['user']['userSubscription'],
): boolean {
  return Boolean(
    userSubscription &&
      !userSubscription.isDeleted &&
      userSubscription.stripeSubscriptionId &&
      userSubscription.status !== SubscriptionStatus.INCOMPLETE,
  );
}

function isExemptFromNeverPaid(organization: NeverPaidSubject): boolean {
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

/**
 * Whether an organization never paid. Cloud has no free tier, so such an
 * organization may run the onboarding but neither publishes nor schedules.
 * False where the paid start does not apply (self-hosted, billing off) and for
 * every paid or comped organization. One read; usable inside a transaction.
 */
export const readIsNeverPaid = traced(
  'readIsNeverPaid',
  async (
    client: NeverPaidStateClient,
    organizationId: string,
  ): Promise<boolean> => {
    if (!isPaidStartEnforced() || !organizationId) {
      return false;
    }
    const organization = await client.organization.findFirst({
      select: neverPaidSubjectSelect(organizationId),
      where: { id: organizationId, isDeleted: false },
    });
    return organization !== null && !isExemptFromNeverPaid(organization);
  },
);
