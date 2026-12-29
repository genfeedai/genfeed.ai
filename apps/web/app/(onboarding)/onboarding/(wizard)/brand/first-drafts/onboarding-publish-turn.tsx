'use client';

import { AgentChatMessage } from '@genfeedai/agent/components/AgentChatMessage';
import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import { APP_ROUTES } from '@genfeedai/contracts/constants';
import { Button } from '@ui/primitives/button';
import { InlineMessage } from '@ui/primitives/inline-message';
import Spinner from '@ui/primitives/spinner';
import { ArrowRight } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import type { OnboardingPublishTurnProps } from '@/features/onboarding/props/first-drafts.props';
import { usePlatformOAuthConnect } from '@/hooks/auth/use-platform-oauth-connect/use-platform-oauth-connect';
import PublishCard from './publish-card';
import { usePublishDrafts } from './use-publish-drafts';

/** Shows the step from its title once its posts are there to be acted on. */
function showStep(posts: HTMLDivElement | null): void {
  posts?.closest('section')?.scrollIntoView?.({ block: 'start' });
}

/**
 * The last step: every post the member did not reject, ready to go out. Nothing
 * is published or scheduled without a click on that post.
 */
export default function OnboardingPublishTurn({
  brandId,
  drafts,
  isContinuing,
  onFinish,
  result,
}: OnboardingPublishTurnProps) {
  const t = useTranslations('pages.onboarding.firstDrafts');
  const { busyPostId, hasLoadError, isLoading, items, onReload, send } =
    usePublishDrafts({ brandId, drafts });
  const connect = usePlatformOAuthConnect({
    brandId,
    returnTo: `${APP_ROUTES.ONBOARDING.BRAND}?step=publish`,
  });
  const [connecting, setConnecting] = useState<string | null>(null);
  const [hasConnectError, setHasConnectError] = useState(false);
  const hasSent = items.some(
    ({ status }) => status !== 'draft' && status !== 'failed',
  );

  return (
    <section className="flex scroll-mt-6 flex-col gap-3">
      <h2 className="text-base font-medium text-foreground">
        {t('publish.title')}
      </h2>
      <AgentChatMessage
        isReadOnly
        message={{
          content: t(
            drafts.length > 0 ? 'publish.description' : 'publish.empty',
          ),
          createdAt: '',
          id: 'onboarding-publish-intro',
          role: 'assistant',
          threadId: 'onboarding',
        }}
        showFooter={false}
      />

      {hasLoadError && items.length === 0 ? (
        <div className="flex flex-wrap items-center gap-3">
          <InlineMessage tone="error">{t('publish.loadFailed')}</InlineMessage>
          <Button
            label={t('errors.retry')}
            onClick={onReload}
            size={ButtonSize.SM}
            variant={ButtonVariant.SECONDARY}
          />
        </div>
      ) : isLoading && drafts.length > 0 ? (
        <Spinner ariaLabel={t('loading')} />
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2" ref={showStep}>
          {items.map((item) => (
            <PublishCard
              imageUrl={
                result.campaignImages?.find(
                  (image) =>
                    image.platform === item.draft.platform && image.url,
                )?.url ?? result.imageUrl
              }
              isBusy={busyPostId === item.post.id}
              isConnecting={connecting === item.draft.platform}
              isDisabled={busyPostId !== null || connecting !== null}
              item={item}
              key={item.post.id}
              onConnect={() => {
                setConnecting(item.draft.platform);
                setHasConnectError(false);
                void connect(
                  item.draft.platform,
                  item.channel.credentialId
                    ? { credentialId: item.channel.credentialId }
                    : undefined,
                )
                  .catch(() => setHasConnectError(true))
                  .finally(() => setConnecting(null));
              }}
              onSend={(scheduledAt) => void send(item.post.id, scheduledAt)}
            />
          ))}
        </div>
      )}
      {hasConnectError ? (
        <InlineMessage tone="error">{t('errors.connect')}</InlineMessage>
      ) : null}

      <div
        aria-label={t('actions.label')}
        className="flex items-center justify-end pt-1"
        role="toolbar"
      >
        <Button
          isDisabled={busyPostId !== null}
          isLoading={isContinuing}
          onClick={() => onFinish(hasSent)}
          variant={hasSent ? ButtonVariant.DEFAULT : ButtonVariant.SECONDARY}
          withWrapper={false}
        >
          {t('actions.finish')}
          <ArrowRight aria-hidden="true" className="size-4" />
        </Button>
      </div>
    </section>
  );
}
