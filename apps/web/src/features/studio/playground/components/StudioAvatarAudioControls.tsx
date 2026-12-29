'use client';

import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import { useAuthedService } from '@hooks/auth/use-authed-service/use-authed-service';
import { logger } from '@services/core/logger.service';
import { VoicesService } from '@services/ingredients/voices.service';
import UsageCostNote from '@ui/feedback/usage-cost-note/UsageCostNote';
import MediaPlayer from '@ui/media-player/MediaPlayer';
import { Button } from '@ui/primitives/button';
import { InlineMessage } from '@ui/primitives/inline-message';
import { MetaLine } from '@ui/typography/meta-line';
import { useTranslations } from 'next-intl';
import { type ReactElement, useState } from 'react';
import { useStudioSpeechEstimate } from '@/features/studio/playground/hooks/useStudioSpeechEstimate';
import {
  buildStudioAvatarSpeechRequest,
  resolveStudioAvatarAudio,
} from '@/features/studio/playground/utils/studio-avatar-request';
import { resolveStudioAssetUrl } from '@/features/studio/playground/utils/studio-playground-asset';
import type { StudioAvatarAudioControlsProps } from '@/features/studio/props/studio-playground-composer.props';
import { requestTopbarBalancesRefresh } from '@/hooks/data/billing/use-topbar-balances/request-topbar-balances-refresh';
import { useTopbarBalances } from '@/hooks/data/billing/use-topbar-balances/use-topbar-balances';

/**
 * Hear the script before paying for the video. The kept audio drives the
 * render for as long as the script and voice stay the same.
 */
export default function StudioAvatarAudioControls({
  onSettingsChange,
  script,
  settings,
}: StudioAvatarAudioControlsProps): ReactElement | null {
  const translate = useTranslations('pages.studioPlayground.avatarAudio');
  const getVoicesService = useAuthedService((token: string) =>
    VoicesService.getInstance(token),
  );
  const [isGenerating, setIsGenerating] = useState(false);
  const [hasFailed, setHasFailed] = useState(false);
  const request = buildStudioAvatarSpeechRequest(settings, script);
  const estimate = useStudioSpeechEstimate(request);
  const { genfeedBalance } = useTopbarBalances();
  const audio = resolveStudioAvatarAudio(settings, script);

  if (!request) return null;

  const isPriceUnavailable =
    estimate.status !== 'loading' && estimate.credits === null;

  const speak = async () => {
    setIsGenerating(true);
    setHasFailed(false);
    try {
      const service = await getVoicesService();
      const voice = await service.generate(request);
      const url = resolveStudioAssetUrl(voice);
      if (!url) throw new Error('The generated narration has no audio');
      onSettingsChange({
        avatarAudio: {
          ingredientId: String(voice.id),
          script: request.text,
          url,
          voiceId: request.voiceId,
        },
      });
    } catch (error: unknown) {
      logger.error('Studio narration preview failed', error);
      setHasFailed(true);
    } finally {
      requestTopbarBalancesRefresh();
      setIsGenerating(false);
    }
  };

  return (
    <div className="mt-2 flex flex-wrap items-center gap-2">
      {audio ? (
        <MediaPlayer
          key={audio.ingredientId}
          className="min-w-64 flex-1"
          label={translate('player')}
          src={audio.url}
          stopOnUnmount
          variant="row"
        />
      ) : null}
      <Button
        isDisabled={estimate.status === 'loading'}
        isLoading={isGenerating}
        label={audio ? translate('redo') : translate('listen')}
        onClick={() => void speak()}
        size={ButtonSize.SM}
        variant={ButtonVariant.SECONDARY}
      />
      {audio ? (
        <Button
          isDisabled={isGenerating}
          label={translate('remove')}
          onClick={() => onSettingsChange({ avatarAudio: undefined })}
          size={ButtonSize.SM}
          variant={ButtonVariant.GHOST}
        />
      ) : null}
      {isPriceUnavailable || audio ? (
        <InlineMessage size="xs" tone="muted">
          <MetaLine
            isInline
            items={[
              isPriceUnavailable ? translate('priceUnavailable') : null,
              audio ? translate('approved') : null,
            ]}
          />
        </InlineMessage>
      ) : null}
      <UsageCostNote
        credits={estimate.billingMode === 'byok' ? null : estimate.credits}
        remaining={genfeedBalance}
      />
      {hasFailed ? (
        <InlineMessage size="xs" tone="error">
          {translate('failed')}
        </InlineMessage>
      ) : null}
    </div>
  );
}
