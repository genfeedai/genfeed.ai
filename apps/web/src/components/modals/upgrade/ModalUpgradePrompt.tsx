'use client';

import {
  ButtonVariant,
  CardVariant,
  ModalEnum,
  type QualityTier,
  SubscriptionTier,
} from '@genfeedai/contracts';
import { APP_ROUTES } from '@genfeedai/contracts/constants';
import {
  QUALITY_TIER_OPTIONS,
  resolveSubscriptionTier,
  TIER_QUALITY_ACCESS,
} from '@genfeedai/helpers';
import { cn } from '@genfeedai/helpers/formatting/cn/cn.util';
import { closeModal } from '@genfeedai/helpers/ui/modal/modal.helper';
import { useOrgUrl } from '@genfeedai/hooks/navigation/use-org-url';
import { EnvironmentService } from '@genfeedai/services/core/environment.service';
import BuyerOnly from '@ui/billing/buyer-only/BuyerOnly';
import Card from '@ui/card/Card';
import ModalActions from '@ui/modals/actions/ModalActions';
import Modal from '@ui/modals/modal/Modal';
import { Alert, AlertDescription, AlertTitle } from '@ui/primitives/alert';
import { Badge } from '@ui/primitives/badge';
import { Button } from '@ui/primitives/button';
import { ArrowRight, ArrowUpRight, Check, Coins, Minus } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useCallback, useState } from 'react';
import { getAccountUsage } from '@/components/topbars/credits-bar/account-usage';
import { useUsageLimitText } from '@/hooks/data/billing/use-usage-notice/use-usage-notice';
import { useSubscription } from '@/hooks/data/subscription/use-subscription/use-subscription';
import { useDesktopRuntimeContext } from '@/hooks/ui/use-desktop-runtime-context/use-desktop-runtime-context';
import type {
  ModalUpgradePromptProps,
  PaymentPromptProps,
} from '@/props/modals/modal-upgrade-prompt.props';

const TIER_LABELS: Record<SubscriptionTier, string> = {
  [SubscriptionTier.FREE]: 'Free',
  [SubscriptionTier.CREATOR]: 'Creator',
  [SubscriptionTier.PRO]: 'Pro',
  [SubscriptionTier.TEAM]: 'Team',
  [SubscriptionTier.SCALE]: 'Scale',
  [SubscriptionTier.ENTERPRISE]: 'Enterprise',
};

const TIER_PRICES: Record<SubscriptionTier, string> = {
  [SubscriptionTier.FREE]: '$0',
  [SubscriptionTier.CREATOR]: '$19',
  [SubscriptionTier.PRO]: '$49',
  [SubscriptionTier.TEAM]: '$149',
  [SubscriptionTier.SCALE]: '$499',
  [SubscriptionTier.ENTERPRISE]: 'Custom',
};

const TIER_ORDER = [
  SubscriptionTier.FREE,
  SubscriptionTier.CREATOR,
  SubscriptionTier.PRO,
  SubscriptionTier.TEAM,
  SubscriptionTier.SCALE,
  SubscriptionTier.ENTERPRISE,
];

const QUALITY_TIERS_BY_ACCESS: Map<QualityTier, SubscriptionTier> =
  TIER_ORDER.reduce((tiersByQuality, tier) => {
    for (const quality of TIER_QUALITY_ACCESS[tier]) {
      if (!tiersByQuality.has(quality)) {
        tiersByQuality.set(quality, tier);
      }
    }

    return tiersByQuality;
  }, new Map<QualityTier, SubscriptionTier>());

function getRequiredTierForQuality(quality: QualityTier): SubscriptionTier {
  const tier = QUALITY_TIERS_BY_ACCESS.get(quality) ?? SubscriptionTier.SCALE;

  // Creator and Pro cannot be bought until their Stripe prices are configured,
  // so point at the next plan that can.
  if (tier === SubscriptionTier.CREATOR && !EnvironmentService.plans.creator) {
    return EnvironmentService.plans.pro
      ? SubscriptionTier.PRO
      : SubscriptionTier.SCALE;
  }

  return tier === SubscriptionTier.PRO && !EnvironmentService.plans.pro
    ? SubscriptionTier.SCALE
    : tier;
}

function useAppNavigation() {
  const [isNavigating, setIsNavigating] = useState(false);
  const { orgHref } = useOrgUrl();

  const navigateTo = useCallback(
    (path: string) => {
      setIsNavigating(true);
      const appUrl = EnvironmentService.apps.app;
      window.location.href = `${appUrl}${orgHref(path)}`;
    },
    [orgHref],
  );

  return { isNavigating, navigateTo };
}

/** A refused action with its two ways out: pay for usage, or pick a plan. */
function PaymentPrompt({
  body,
  buyLabel,
  heading,
  modalId,
  plansLabel,
  title,
}: PaymentPromptProps) {
  const { isNavigating, navigateTo } = useAppNavigation();

  return (
    <Modal id={modalId} title={title}>
      <div className="space-y-6 py-2">
        <Alert icon={<Coins />} variant="info">
          <AlertTitle>{heading}</AlertTitle>
          <AlertDescription>{body}</AlertDescription>
        </Alert>

        <BuyerOnly>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Button
              variant={ButtonVariant.DEFAULT}
              onClick={() => navigateTo(APP_ROUTES.SETTINGS.CREDITS)}
              isDisabled={isNavigating}
              isLoading={isNavigating}
              className="w-full"
            >
              {buyLabel}
              <ArrowRight className="size-4" />
            </Button>
            <Button
              variant={ButtonVariant.SECONDARY}
              onClick={() => navigateTo(APP_ROUTES.SETTINGS.SUBSCRIPTION)}
              isDisabled={isNavigating}
              className="w-full"
            >
              {plansLabel}
            </Button>
          </div>
        </BuyerOnly>
      </div>
    </Modal>
  );
}

function CatalogPaymentPrompt({
  modalId,
  namespace,
}: {
  modalId: ModalEnum;
  namespace: 'ui.creditsRequiredPrompt' | 'ui.publishingPaymentPrompt';
}) {
  const translate = useTranslations(namespace);

  return (
    <PaymentPrompt
      body={translate('body')}
      buyLabel={translate('buyCredits')}
      heading={translate('heading')}
      modalId={modalId}
      plansLabel={translate('seePlans')}
      title={translate('title')}
    />
  );
}

/** With a plan the prompt names the limit and says when it resets. */
function WebUsageRequiredPrompt() {
  const translate = useTranslations('ui.creditsRequiredPrompt');
  const { creditsBreakdown } = useSubscription();
  const usage = getAccountUsage({
    balance: creditsBreakdown?.total ?? null,
    creditsBreakdown,
    lowCreditThreshold: null,
  });
  const limit = useUsageLimitText(usage);

  if (!limit) {
    return (
      <CatalogPaymentPrompt
        modalId={ModalEnum.CREDITS_REQUIRED}
        namespace="ui.creditsRequiredPrompt"
      />
    );
  }

  return (
    <PaymentPrompt
      body={[limit.limitResets, limit.next, translate('kept')]
        .filter(Boolean)
        .join(' ')}
      buyLabel={translate('getExtraUsage')}
      heading={
        usage.status === 'empty' ? limit.reachedLabel : translate('heading')
      }
      modalId={ModalEnum.CREDITS_REQUIRED}
      plansLabel={translate('seePlans')}
      title={translate('title')}
    />
  );
}

/**
 * Shown whenever the API refuses a usage-spending action with
 * `INSUFFICIENT_CREDITS` (generate, clips, batch, editor renders, agent runs).
 * Admission is all-or-nothing, so this is also the answer when some usage is
 * left but not enough for the action. Read-only pages stay reachable.
 */
function UsageRequiredPrompt() {
  const runtime = useDesktopRuntimeContext();

  // The desktop shells have no plan to read, so they get the general wording.
  return runtime.status === 'web' ? (
    <WebUsageRequiredPrompt />
  ) : (
    <CatalogPaymentPrompt
      modalId={ModalEnum.CREDITS_REQUIRED}
      namespace="ui.creditsRequiredPrompt"
    />
  );
}

export default function ModalUpgradePrompt({
  currentTier = SubscriptionTier.FREE,
  lockedQualityTier,
  reason = 'plan',
}: ModalUpgradePromptProps) {
  if (reason === 'credits') {
    return <UsageRequiredPrompt />;
  }

  // Never paid: the same two ways out, worded for a refused publish.
  if (reason === 'publishing') {
    return (
      <CatalogPaymentPrompt
        modalId={ModalEnum.PUBLISHING_PAYMENT_REQUIRED}
        namespace="ui.publishingPaymentPrompt"
      />
    );
  }

  return (
    <PlanUpgradePrompt
      currentTier={currentTier}
      lockedQualityTier={lockedQualityTier}
    />
  );
}

function PlanUpgradePrompt({
  currentTier: persistedTier,
  lockedQualityTier,
}: ModalUpgradePromptProps) {
  const currentTier = resolveSubscriptionTier(persistedTier);
  const translate = useTranslations('ui.upgradePrompt');
  const { isNavigating, navigateTo } = useAppNavigation();

  const requiredTier = lockedQualityTier
    ? getRequiredTierForQuality(lockedQualityTier)
    : SubscriptionTier.SCALE;

  const lockedLabel = lockedQualityTier
    ? QUALITY_TIER_OPTIONS.find((o) => o.value === lockedQualityTier)?.label
    : undefined;

  const handleUpgrade = useCallback(() => {
    navigateTo(APP_ROUTES.SETTINGS.SUBSCRIPTION);
  }, [navigateTo]);

  const handleDismiss = useCallback(() => {
    closeModal(ModalEnum.UPGRADE_PROMPT);
  }, []);

  // Already on the required plan (another feature gate): show it alone.
  const plans =
    currentTier === requiredTier
      ? [{ isRecommended: true, tier: requiredTier }]
      : [
          { isRecommended: false, tier: currentTier },
          { isRecommended: true, tier: requiredTier },
        ];

  return (
    <Modal
      id={ModalEnum.UPGRADE_PROMPT}
      size="md"
      title={
        lockedLabel
          ? translate('title', {
              plan: TIER_LABELS[requiredTier],
              quality: lockedLabel,
            })
          : translate('titleFallback')
      }
    >
      <div
        className={cn(
          'grid gap-2',
          plans.length > 1 ? 'grid-cols-2' : 'grid-cols-1',
        )}
      >
        {plans.map(({ isRecommended, tier }) => (
          <Card
            key={tier}
            variant={CardVariant.INSET}
            isSelected={isRecommended}
          >
            <div>
              {isRecommended ? (
                <Badge
                  icon={<ArrowUpRight aria-hidden="true" />}
                  variant="default"
                >
                  {translate('recommended')}
                </Badge>
              ) : (
                <Badge variant="secondary">{translate('yourPlan')}</Badge>
              )}
              <div className="mt-1 text-sm font-semibold">
                {TIER_LABELS[tier]}
              </div>
              <div className="mt-2 text-2xl font-semibold">
                {TIER_PRICES[tier]}
                {tier === SubscriptionTier.ENTERPRISE ? null : (
                  <span className="text-xs font-normal text-muted-foreground">
                    {translate('perMonth')}
                  </span>
                )}
              </div>
            </div>
            <ul className="flex flex-col gap-2">
              {QUALITY_TIER_OPTIONS.map(({ label, value }) => {
                const hasAccess = TIER_QUALITY_ACCESS[tier].includes(value);
                return (
                  <li
                    key={value}
                    className={cn(
                      'flex items-center gap-2 text-xs',
                      !hasAccess && 'text-muted-foreground',
                    )}
                  >
                    {hasAccess ? (
                      <Check
                        aria-hidden="true"
                        className={cn(
                          'size-3.5',
                          isRecommended && 'text-primary',
                        )}
                      />
                    ) : (
                      <Minus
                        aria-hidden="true"
                        className="size-3.5 opacity-50"
                      />
                    )}
                    {translate('quality', { quality: label })}
                  </li>
                );
              })}
            </ul>
          </Card>
        ))}
      </div>

      <ModalActions>
        <Button onClick={handleDismiss} variant={ButtonVariant.GHOST}>
          {translate('notNow')}
        </Button>
        <BuyerOnly>
          <Button
            isDisabled={isNavigating}
            isLoading={isNavigating}
            onClick={handleUpgrade}
            variant={ButtonVariant.DEFAULT}
          >
            {isNavigating ? (
              translate('redirecting')
            ) : (
              <>
                {translate('upgradeTo', { plan: TIER_LABELS[requiredTier] })}
                <ArrowRight aria-hidden="true" className="size-4" />
              </>
            )}
          </Button>
        </BuyerOnly>
      </ModalActions>
    </Modal>
  );
}
