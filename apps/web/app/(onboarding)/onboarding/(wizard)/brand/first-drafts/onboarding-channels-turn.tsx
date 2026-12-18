'use client';

import { AgentChatMessage } from '@genfeedai/agent/components/AgentChatMessage';
import { ButtonVariant } from '@genfeedai/contracts';
import { APP_ROUTES } from '@genfeedai/contracts/constants';
import { Button } from '@ui/primitives/button';
import { ArrowRight } from 'lucide-react';
import { useTranslations } from 'next-intl';
import type { OnboardingChannelsTurnProps } from '@/features/onboarding/props/first-drafts.props';
import AllChannelsDialog from './all-channels-dialog';
import ConnectPlatforms from './connect-platforms';

/**
 * Optional social channel connection turn rendered inline inside the
 * onboarding conversation.
 */
export default function OnboardingChannelsTurn({
  brandId,
  canContinue,
  canSkip,
  isActive,
  isContinuing,
  isLastStep,
  isStartingCheckout,
  onAdvance,
  onConnectedChange,
}: OnboardingChannelsTurnProps) {
  const t = useTranslations('pages.onboarding.firstDrafts');

  return (
    <div className="flex flex-col gap-3">
      <AgentChatMessage
        isReadOnly
        message={{
          content: t('channels.description'),
          createdAt: '',
          id: 'onboarding-channels-intro',
          role: 'assistant',
          threadId: 'onboarding',
        }}
        showFooter={false}
      />

      <ConnectPlatforms
        brandId={brandId}
        onConnectedChange={onConnectedChange}
        returnTo={`${APP_ROUTES.ONBOARDING.BRAND}?step=channels`}
      />

      <div
        aria-label={t('actions.label')}
        className="flex flex-wrap items-center justify-between gap-2 pt-1"
        role="toolbar"
      >
        <AllChannelsDialog />
        {isActive ? (
          <div className="flex flex-wrap items-center gap-2">
            {canSkip ? (
              <Button
                isDisabled={isContinuing || isStartingCheckout}
                label={t('actions.skipStep')}
                onClick={onAdvance}
                variant={ButtonVariant.SECONDARY}
                withWrapper={false}
              />
            ) : null}
            {canContinue ? (
              <Button
                isLoading={isContinuing}
                onClick={onAdvance}
                withWrapper={false}
              >
                {t(isLastStep ? 'actions.finish' : 'actions.continue')}
                <ArrowRight aria-hidden="true" className="size-4" />
              </Button>
            ) : null}
          </div>
        ) : null}
      </div>
    </div>
  );
}
