import {
  hasOrganizationBillingHint,
  shouldShowCreditsNav,
} from '@genfeedai/config/license';
import { useBrand } from '@genfeedai/contexts/user/brand-context/brand-context';
import { SubscriptionStatus } from '@genfeedai/contracts';
import type {
  IBillingPortalResponse,
  SubscriptionChangePreview,
} from '@genfeedai/contracts/interfaces';
import type { UseSubscriptionReturn } from '@genfeedai/contracts/interfaces/hooks/hooks.interface';
import { StripeService } from '@genfeedai/services/billing/stripe.service';
import { SubscriptionsService } from '@genfeedai/services/billing/subscriptions.service';
import { logger } from '@genfeedai/services/core/logger.service';
import { NotificationsService } from '@genfeedai/services/core/notifications.service';
import { OrganizationsService } from '@genfeedai/services/organization/organizations.service';
import { getApiErrorMessage } from '@genfeedai/utils/error/error-handler.util';
import { useAuthIdentity } from '@hooks/auth/use-auth-identity/use-auth-identity';
import { useAuthedService } from '@hooks/auth/use-authed-service/use-authed-service';
import { useScopedQuery } from '@hooks/data/use-scoped-query/use-scoped-query';
import { useCanReadBrandData } from '@/hooks/navigation/use-has-no-assigned-brand/use-has-no-assigned-brand';
import { openInNewTab } from '@/lib/navigation/open-in-new-tab';

const SUBSCRIPTION_CACHE_TTL_MS = 60_000;
const CREDITS_CACHE_TTL_MS = 30_000;

export function useSubscription(): UseSubscriptionReturn {
  const { userId } = useAuthIdentity();
  const { organizationId } = useBrand();
  const canReadBrandData = useCanReadBrandData();

  const notificationsService = NotificationsService.getInstance();

  const getSubscriptionsService = useAuthedService((token: string) =>
    SubscriptionsService.getInstance(token),
  );

  const getStripeService = useAuthedService((token: string) =>
    StripeService.getInstance(token),
  );

  const getOrganizationsService = useAuthedService((token: string) =>
    OrganizationsService.getInstance(token),
  );

  const subscriptionQueryKey = ['subscription', organizationId];
  const creditsQueryKey = [
    'credits-breakdown',
    organizationId ?? 'no-org',
    userId,
  ];

  const {
    data: subscription = null,
    isLoading: isLoadingSubscription,
    refetch: refetchSubscription,
  } = useScopedQuery({
    queryKey: subscriptionQueryKey,
    queryFn: async () => {
      if (!organizationId) {
        return null;
      }

      const service = await getOrganizationsService();
      const data = await service.findOrganizationSubscription(organizationId);

      return data || null;
    },
    staleTime: SUBSCRIPTION_CACHE_TTL_MS,
    isReady: !!organizationId,
  });

  const hasActiveSubscription =
    subscription?.status === SubscriptionStatus.ACTIVE;
  // Billing-enabled free/trial orgs still have a wallet. Community credits
  // navigation offers Cloud purchases, but its local subscription API is absent.
  // The key carries the organization, so a read made before it is known would
  // be made again under the real key a moment later.
  const wantsCredits = Boolean(
    canReadBrandData &&
      hasOrganizationBillingHint() &&
      (hasActiveSubscription || shouldShowCreditsNav()),
  );

  const shouldLoadCredits = wantsCredits && !!userId && !!organizationId;

  const {
    data: creditsBreakdown = null,
    isLoading: isLoadingCredits,
    refetch: refetchCredits,
    error: creditsQueryError,
    isError: isCreditsError,
  } = useScopedQuery({
    queryKey: creditsQueryKey,
    queryFn: async () => {
      if (!shouldLoadCredits) {
        return null;
      }

      const service = await getSubscriptionsService();
      return await service.getCreditsBreakdown();
    },
    staleTime: CREDITS_CACHE_TTL_MS,
    enabled: wantsCredits,
    isReady: !!userId && !!organizationId,
  });

  const isLoading = isLoadingSubscription || isLoadingCredits;
  const error = isCreditsError
    ? getApiErrorMessage(creditsQueryError, 'Failed to load credit balance')
    : null;

  const openBillingPortal = async () => {
    try {
      // The tab opens inside the click, before any request, so a popup
      // blocker allows it.
      await openInNewTab(async () => {
        const service = await getStripeService();
        // Stripe returns the customer to wherever they left the app; the
        // server only knows the origin, so the current path travels with the
        // request.
        const returnPath =
          typeof window === 'undefined'
            ? undefined
            : `${window.location.pathname}${window.location.search}`;
        const response: IBillingPortalResponse =
          await service.getPortalUrl(returnPath);

        return response.url;
      });
    } catch (err) {
      logger.error('Failed to open billing portal:', err);
      notificationsService.error('Failed to open billing portal');
    }
  };

  const previewPlanChange = async (
    newPriceId: string,
  ): Promise<SubscriptionChangePreview> => {
    try {
      const service = await getSubscriptionsService();

      return await service.previewSubscriptionChange(newPriceId);
    } catch (err) {
      // The caller renders the message: the API classifies this failure with a
      // public code and a retry allowance, and acting on either needs the
      // caller's own state. Emitting a generic toast here as well produced two
      // notifications for one failure.
      logger.error('Failed to preview subscription change:', err);
      throw err;
    }
  };

  const changeSubscriptionPlan = async (newPriceId: string): Promise<void> => {
    try {
      const service = await getSubscriptionsService();
      await service.changeSubscriptionPlan(newPriceId);

      await refetchSubscription();
      await refetchCredits();

      notificationsService.success('Subscription plan changed');
    } catch (err) {
      // Classified the same way as the preview above, and rendered by the
      // caller for the same reason.
      logger.error('Failed to change subscription plan:', err);
      throw err;
    }
  };

  const refreshSubscription = async () => {
    await refetchSubscription();
  };

  const refreshCreditsBreakdown = async () => {
    if (!shouldLoadCredits) return;
    await refetchCredits();
  };

  return {
    changeSubscriptionPlan,
    creditsBreakdown,
    error,

    isLoading,
    isSubscriptionActive: hasActiveSubscription,

    openBillingPortal,
    previewPlanChange,
    refreshCreditsBreakdown,
    refreshSubscription,
    subscription,
  };
}
