'use client';

import { ButtonSize, CredentialPlatform } from '@genfeedai/contracts';
import { APP_ROUTES } from '@genfeedai/contracts/constants';
import {
  InstagramIcon,
  XTwitterIcon,
} from '@genfeedai/helpers/ui/icons/brands';
import { useAuthedQuery } from '@hooks/auth/use-authed-query/use-authed-query';
import { logger } from '@services/core/logger.service';
import { CredentialsService } from '@services/organization/credentials.service';
import { Button } from '@ui/primitives/button';
import { InlineMessage } from '@ui/primitives/inline-message';
import { MessageCircleQuestion } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import type { OnboardingAccountAnswerProps } from '@/features/onboarding/props/first-drafts.props';
import { usePlatformOAuthConnect } from '@/hooks/auth/use-platform-oauth-connect/use-platform-oauth-connect';
import { toXHandle } from './first-drafts.util';
import OnboardingComposer from './onboarding-composer';
import OnboardingStartOption from './onboarding-start-option';

/**
 * A brand known by its account. An X profile is public, so its handle is
 * enough. Instagram shows an account's posts only to someone signed in to it:
 * those posts teach the voice, and the brand questions say what it sells. The
 * questions stay open for a member who cannot or will not sign in.
 */
export default function OnboardingAccountAnswer({
  brandId,
  isBusy,
  onAnswer,
  onXHandle,
  submitLabel,
}: OnboardingAccountAnswerProps) {
  const t = useTranslations('pages.onboarding.firstDrafts');
  const connect = usePlatformOAuthConnect({
    brandId,
    returnTo: `${APP_ROUTES.ONBOARDING.BRAND}?entry=account`,
  });
  const [handle, setHandle] = useState('');
  const [error, setError] = useState<'connect' | 'invalidHandle' | null>(null);
  const [isConnecting, setIsConnecting] = useState(false);
  // Without this read the sign-in is offered again, which connects it as well.
  const readinessQuery = useAuthedQuery({
    queryFn: (service, signal) =>
      service.listBrandPublishingReadiness(brandId, signal),
    queryKey: ['onboarding-connected-accounts', brandId],
    retry: false,
    service: (token: string) => CredentialsService.getInstance(token),
  });
  const hasInstagram = (readinessQuery.data ?? []).some(
    (row) =>
      row.credentialId &&
      String(row.providerKey).toLowerCase() === CredentialPlatform.INSTAGRAM,
  );

  const submitHandle = (value: string) => {
    const xHandle = toXHandle(value);
    if (!xHandle) {
      onAnswer('x', 'rejected');
      setError('invalidHandle');
      return;
    }
    onAnswer('x');
    onXHandle(xHandle);
  };

  const connectInstagram = async () => {
    onAnswer('instagram');
    setError(null);
    setIsConnecting(true);
    try {
      await connect(CredentialPlatform.INSTAGRAM);
    } catch (caught) {
      logger.error('Failed to connect Instagram in onboarding', caught);
      setError('connect');
    } finally {
      setIsConnecting(false);
    }
  };

  if (hasInstagram)
    return (
      <div className="flex flex-col items-center gap-4 text-center">
        <InlineMessage tone="success">
          {t('start.account.connected')}
        </InlineMessage>
        <Button
          isDisabled={isBusy}
          label={t('start.account.questions')}
          onClick={() => onAnswer('questions')}
          size={ButtonSize.LG}
          withWrapper={false}
        />
      </div>
    );

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-2">
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <XTwitterIcon aria-hidden="true" className="size-4 shrink-0" />
          {t('start.account.xHint')}
        </div>
        <OnboardingComposer
          ariaLabel={t('start.account.xLabel')}
          isBusy={isBusy}
          isInline
          onChange={(value) => {
            setHandle(value);
            setError(null);
          }}
          onSubmit={submitHandle}
          placeholder={t('start.account.xPlaceholder')}
          submitLabel={submitLabel}
          submitTestId="onboarding-x-submit"
          value={handle}
        />
        {error === 'invalidHandle' ? (
          <InlineMessage tone="error">
            {t('errors.invalidHandle')}
          </InlineMessage>
        ) : null}
      </div>

      <div className="flex flex-col gap-2">
        <OnboardingStartOption
          description={t('start.account.instagramDescription')}
          icon={
            <InstagramIcon
              aria-hidden="true"
              className="size-5 shrink-0 text-platform-instagram"
            />
          }
          isDisabled={isBusy || isConnecting}
          onClick={() => void connectInstagram()}
          testId="onboarding-start-instagram"
          title={t('start.account.instagramTitle')}
        />
        {error === 'connect' ? (
          <InlineMessage tone="error">{t('errors.connect')}</InlineMessage>
        ) : null}
        <OnboardingStartOption
          description={t('start.none.description')}
          icon={
            <MessageCircleQuestion
              aria-hidden="true"
              className="size-5 shrink-0"
            />
          }
          isDisabled={isBusy}
          onClick={() => onAnswer('questions')}
          testId="onboarding-start-questions"
          title={t('start.account.noAccess')}
        />
      </div>
    </div>
  );
}
