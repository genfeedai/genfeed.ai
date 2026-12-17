'use client';

import { useBrand } from '@contexts/user/brand-context/brand-context';
import {
  ButtonVariant,
  CardGap,
  CardPadding,
  formatEnumLabel,
  SubscriptionStatus,
  SubscriptionTier,
} from '@genfeedai/contracts';
import {
  formatCreditBalanceExact,
  formatCreditsUsed,
} from '@genfeedai/contracts/constants';
import {
  getPlanEntitlementForTier,
  getPlanLabel,
  type PlanTier,
} from '@genfeedai/pricing';
import Card from '@ui/card/Card';
import { SkeletonCard } from '@ui/display/skeleton/skeleton';
import { Alert, AlertDescription, AlertTitle } from '@ui/primitives/alert';
import { Badge } from '@ui/primitives/badge';
import { Button } from '@ui/primitives/button';
import DateText from '@ui/time/DateText';
import { Text } from '@ui/typography/text';
import { ExternalLink } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useBillingAccount } from '@/features/settings/hooks/use-billing-account/use-billing-account';
import type { SubscriptionStatCellProps } from '@/features/settings/props/subscription-page.props';
import { useSubscription } from '@/hooks/data/subscription/use-subscription/use-subscription';
import { useDesktopRuntimeContext } from '@/hooks/ui/use-desktop-runtime-context/use-desktop-runtime-context';
import UpgradePlan from './upgrade-plan';

/**
 * `subscription.category` is not serialized to the client, so the plan name is
 * read from the organization's entitlement tier — the same value that drives
 * the limits grid below it.
 */
const SUBSCRIPTION_TIER_LABELS: Record<string, string> = {
  creator: getPlanLabel('creator'),
  enterprise: getPlanLabel('enterprise'),
  free: 'Free',
  payg: getPlanLabel('payg'),
  pro: getPlanLabel('pro'),
  scale: getPlanLabel('scale'),
  team: getPlanLabel('team'),
};

/** Self-serve upgrades, cheapest first; a plan offers only those above it. */
const UPGRADE_LADDER: PlanTier[] = ['pro', 'team', 'scale'];

function getUpgradeTiers(tier?: string | null): PlanTier[] {
  const normalizedTier = tier?.trim().toLowerCase();

  if (
    normalizedTier === SubscriptionTier.SCALE ||
    normalizedTier === SubscriptionTier.ENTERPRISE
  ) {
    return [];
  }

  const position = UPGRADE_LADDER.indexOf(normalizedTier as PlanTier);

  return UPGRADE_LADDER.slice(position + 1);
}

function formatSubscriptionTierLabel(tier?: string | null): string {
  const normalizedTier = tier?.trim().toLowerCase();

  return (normalizedTier && SUBSCRIPTION_TIER_LABELS[normalizedTier]) || 'Free';
}

function formatPlanLimit(limit: number | null): string {
  return limit === null ? 'Unlimited' : limit.toLocaleString('en-US');
}

function getApiAccessLabel(
  entitlement: ReturnType<typeof getPlanEntitlementForTier>,
): string {
  if (!entitlement.apiAccess) {
    return 'Paid plans';
  }

  return entitlement.apiRateLimit === null ? 'Custom' : 'Included';
}

/**
 * Whole credits, rounded down, like the account menu and the Credits page. A
 * balance of 709.96 reads 709 on every surface, never 710 on one of them.
 */
function formatCredits(value: number): string {
  return formatCreditBalanceExact(value);
}

function StatCell({ label, value }: SubscriptionStatCellProps) {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <Text as="p" size="xs" color="muted">
        {label}
      </Text>
      <Text as="p" weight="semibold" className="truncate tabular-nums">
        {value}
      </Text>
    </div>
  );
}

/** Plan, entitlements, Stripe portal — not credit top-ups. */
export default function SettingsSubscriptionPage() {
  const runtime = useDesktopRuntimeContext();
  const translate = useTranslations('common.subscription');
  if (runtime.status === 'loading' || runtime.status === 'switching') {
    return <SkeletonCard label={translate('title')} showImage={false} />;
  }
  if (runtime.status !== 'web' && runtime.status !== 'ready') {
    return (
      <div className="flex flex-col gap-4 pb-10">
        <h1 className="sr-only">{translate('title')}</h1>
        <Alert>
          <AlertTitle>{translate('unavailableTitle')}</AlertTitle>
          <AlertDescription>
            {translate('unavailableDescription')}
          </AlertDescription>
        </Alert>
      </div>
    );
  }

  return <SettingsSubscriptionContent />;
}

function SettingsSubscriptionContent() {
  const translateText = useTranslations(
    'pages.organizationSettings.subscription',
  );

  const translate = useTranslations('common');
  const { isReady, organizationId, settings } = useBrand();
  const {
    creditsBreakdown,
    error: creditsError,
    subscription,
    isLoading,
    isSubscriptionActive,
    openBillingPortal,
  } = useSubscription();
  const { account: billingAccount, isLoading: isBillingAccountLoading } =
    useBillingAccount();
  // The Credits page and the account menu read plan usage from the credits
  // breakdown, so this organization's figure here does too. The billing
  // account only knows all-time spend, which disagrees once a cycle resets, so
  // a failed credits request shows no figure instead of that one.
  const cycleUsed = creditsBreakdown?.cycleUsed;
  const formatOwnUsage = (allTimeUsage: number) =>
    creditsError ? '—' : formatCreditsUsed(cycleUsed ?? allTimeUsage);

  const isPlanLoading = !isReady || isLoading;
  // Provisioning creates an INCOMPLETE row before Stripe checkout. Free is
  // usable without checkout; an actual Stripe subscription keeps its status.
  // A tier the page cannot map (stale casing, legacy value) is shown and
  // entitled as Free, so it must also read as Free here.
  const isFreePlanActive =
    formatSubscriptionTierLabel(settings?.subscriptionTier) ===
      SUBSCRIPTION_TIER_LABELS[SubscriptionTier.FREE] &&
    !subscription?.stripeSubscriptionId &&
    (!subscription || subscription.status === SubscriptionStatus.INCOMPLETE);
  const tierLabel = formatSubscriptionTierLabel(settings?.subscriptionTier);
  // Free and pay-as-you-go have no recurring period, so no renewal date.
  const isWithoutRenewal =
    tierLabel === SUBSCRIPTION_TIER_LABELS[SubscriptionTier.FREE] ||
    tierLabel === SUBSCRIPTION_TIER_LABELS.payg;
  // An unmapped tier reads as Free above, so it is offered Free's upgrades.
  const upgradeTiers = getUpgradeTiers(
    tierLabel === SUBSCRIPTION_TIER_LABELS[SubscriptionTier.FREE]
      ? SubscriptionTier.FREE
      : settings?.subscriptionTier,
  );
  const displayedStatus = isFreePlanActive
    ? SubscriptionStatus.ACTIVE
    : subscription?.status;
  const planEntitlement = getPlanEntitlementForTier(settings?.subscriptionTier);
  const limits = [
    {
      label: translateText('organizations'),
      value: formatPlanLimit(planEntitlement.organizationLimit),
    },
    {
      label: translateText('brands'),
      value: formatPlanLimit(planEntitlement.brandLimit),
    },
    {
      label: translateText('channels'),
      value: formatPlanLimit(planEntitlement.channelLimit),
    },
    {
      label: translateText('seats'),
      value: formatPlanLimit(planEntitlement.seatLimit),
    },
    { label: translateText('api'), value: getApiAccessLabel(planEntitlement) },
    {
      label: translateText('bringYourOwnKeys'),
      value: planEntitlement.byokAccess ? 'Included' : 'Paid plans',
    },
  ];

  return (
    <div className="flex flex-col gap-4 pb-10">
      <h1 className="sr-only">{translateText('subscription')}</h1>

      <Card
        label={translateText('currentPlan')}
        padding={CardPadding.LG}
        gap={CardGap.LG}
        headerAction={
          !isBillingAccountLoading && (
            <Button
              variant={ButtonVariant.DEFAULT}
              onClick={openBillingPortal}
              disabled={billingAccount?.capabilities.canOpenPortal === false}
              icon={<ExternalLink className="size-4" />}
            >
              {translateText('openBillingPortal')}
            </Button>
          )
        }
      >
        {isPlanLoading ? (
          <SkeletonCard showImage={false} />
        ) : displayedStatus ? (
          <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
            <div className="flex items-center gap-3">
              <Text as="p" size="xl" weight="semibold">
                {tierLabel}
              </Text>
              <Badge
                variant={
                  isFreePlanActive || isSubscriptionActive
                    ? 'success'
                    : 'warning'
                }
              >
                {formatEnumLabel(displayedStatus)}
              </Badge>
            </div>
            {!isWithoutRenewal && subscription?.currentPeriodEnd && (
              <Text as="p" size="sm" color="muted">
                {translateText('currentPeriodEnds')}{' '}
                <span className="font-medium text-foreground">
                  <DateText
                    hasTime={false}
                    value={subscription.currentPeriodEnd}
                  />
                </span>
              </Text>
            )}
          </div>
        ) : (
          <Text as="p" color="muted">
            {translateText('noActiveSubscriptionSubscribeTo')}
          </Text>
        )}

        <div className="grid grid-cols-2 gap-4 border-t border-border pt-4 sm:grid-cols-3 lg:grid-cols-6">
          {limits.map((limit) => (
            <StatCell
              key={limit.label}
              label={limit.label}
              value={isReady ? limit.value : '-'}
            />
          ))}
        </div>

        {upgradeTiers.length > 0 && !isPlanLoading ? (
          <UpgradePlan tiers={upgradeTiers} />
        ) : null}

        {billingAccount?.kind === 'account' ? (
          <div className="flex flex-col gap-4 border-t border-border pt-4">
            <div className="flex items-center justify-between gap-3">
              <Text as="p" size="sm" weight="semibold">
                {translateText('billingAccount')}
              </Text>
              <Badge
                variant={billingAccount.isIdentityStale ? 'warning' : 'success'}
              >
                {formatEnumLabel(billingAccount.status)}
              </Badge>
            </div>
            {billingAccount.isIdentityStale ? (
              <Text as="p" size="sm" color="destructive">
                {translateText('billingIdentityIsStaleCheckout')}
              </Text>
            ) : null}
            <div className="grid grid-cols-3 gap-4">
              <StatCell
                label={translateText('available')}
                value={formatCredits(billingAccount.wallet.available)}
              />
              <StatCell
                label={translateText('held')}
                value={formatCredits(billingAccount.wallet.held)}
              />
              <StatCell
                label={translateText('settled')}
                value={formatCredits(billingAccount.wallet.settled)}
              />
            </div>
            <div className="flex flex-col gap-2">
              <Text as="p" size="xs" color="muted">
                {translateText('fundedOrganizations')}
              </Text>
              {billingAccount.linkedOrganizations.map((link) => (
                <div
                  className="flex items-center justify-between gap-3"
                  key={link.organizationId}
                >
                  <Text as="p" size="sm" weight="medium">
                    {link.label}
                  </Text>
                  <Text as="p" size="sm" color="muted" className="tabular-nums">
                    {link.organizationId === organizationId
                      ? formatOwnUsage(link.usage)
                      : formatCreditsUsed(link.usage)}{' '}
                    {translateText('used')}
                  </Text>
                </div>
              ))}
            </div>
          </div>
        ) : null}

        {billingAccount?.kind === 'organization' ? (
          <div className="flex flex-col gap-3 border-t border-border pt-4">
            <div className="flex items-center justify-between gap-3">
              <Text as="p" size="sm" weight="semibold">
                {translate('subscription.billingAccount.title')}
              </Text>
              <Badge variant={billingAccount.isLinked ? 'success' : 'warning'}>
                {billingAccount.isLinked
                  ? translate('subscription.billingAccount.linked')
                  : translate('subscription.billingAccount.notLinked')}
              </Badge>
            </div>
            <Text as="p" size="sm" color="muted">
              {translate('subscription.billingAccount.linkedHeading')}
            </Text>
            <Text as="p" size="sm" color="muted">
              {translate('subscription.billingAccount.sharedDescription')}
            </Text>
            <div className="grid grid-cols-2 gap-4">
              <StatCell
                label={translate('subscription.billingAccount.usageLabel')}
                value={formatOwnUsage(billingAccount.usage)}
              />
              {billingAccount.monthlyBudgetCredits !== null ? (
                <StatCell
                  label={translate(
                    'subscription.billingAccount.monthlyBudgetLabel',
                  )}
                  value={formatCredits(billingAccount.monthlyBudgetCredits)}
                />
              ) : null}
            </div>
          </div>
        ) : null}
      </Card>
    </div>
  );
}
