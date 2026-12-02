import { useCurrentUser } from '@contexts/user/user-context/user-context';
import { useResetOnChange } from '@hooks/utils/use-reset-on-change/use-reset-on-change';
import { ManagedCreditsService } from '@services/billing/managed-credits.service';
import { logger } from '@services/core/logger.service';
import { NotificationsService } from '@services/core/notifications.service';
import { Input } from '@ui/primitives/input';
import { Label } from '@ui/primitives/label';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import CreditTopUpPanel from './credit-top-up-panel';

export default function ManagedCreditsCheckoutCard() {
  const translate = useTranslations('pages.organizationSettings.credits');

  const { currentUser } = useCurrentUser();
  const [email, setEmail] = useState(currentUser?.email ?? '');
  const [isStartingCheckout, setIsStartingCheckout] = useState(false);

  useResetOnChange([currentUser?.email], () => {
    if (currentUser?.email) {
      setEmail((previousEmail) => previousEmail || currentUser.email || '');
    }
  });

  const handleStartCheckout = async ({ credits }: { credits: number }) => {
    const normalizedEmail = email.trim();

    if (!normalizedEmail) {
      NotificationsService.getInstance().error(
        'Add a valid email before checkout.',
      );
      return;
    }

    setIsStartingCheckout(true);

    try {
      const result = await ManagedCreditsService.createCheckoutSession({
        cancelUrl: window.location.href,
        email: normalizedEmail,
        firstName: currentUser?.firstName || undefined,
        lastName: currentUser?.lastName || undefined,
        quantity: credits,
        successUrl: `${window.location.origin}/managed-credits/success?session_id={CHECKOUT_SESSION_ID}`,
      });

      window.location.href = result.url;
    } catch (error) {
      logger.error('Failed to start managed credits checkout', error);
      const detail =
        error instanceof Error && error.message.trim()
          ? error.message.trim()
          : 'Failed to start managed credits checkout.';
      NotificationsService.getInstance().error(
        detail.includes('Genfeed Cloud') || detail.includes('self-hosted')
          ? `${detail} For local Stripe PAYG, set GENFEED_CLOUD=true and NEXT_PUBLIC_GENFEED_CLOUD=true outside production, then use org checkout (not managed).`
          : detail,
      );
      setIsStartingCheckout(false);
    }
  };

  return (
    <CreditTopUpPanel
      title={translate('buyCredits')}
      helperContent={
        <div className="flex flex-wrap items-center gap-2 sm:gap-3">
          <Label
            htmlFor="provisioning-email"
            className="shrink-0 text-foreground"
          >
            {translate('receiptEmail')}
          </Label>
          <Input
            id="provisioning-email"
            type="email"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            placeholder={translate('youExampleCom')}
            aria-label={translate('provisioningEmail')}
            className="h-9 max-w-sm flex-1"
          />
        </div>
      }
      isSubmitDisabled={!email.trim()}
      isStartingCheckout={isStartingCheckout}
      submitLabel="Get credits"
      onSubmit={handleStartCheckout}
    />
  );
}
