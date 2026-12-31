'use client';

import { ButtonSize, ButtonVariant, ComponentSize } from '@genfeedai/contracts';
import { cn } from '@genfeedai/helpers/formatting/cn/cn.util';
import { formatDuration } from '@genfeedai/helpers/video-duration.helper';
import { useMediaPlayback } from '@ui/media-player/media-playback';
import { Button } from '@ui/primitives/button';
import { Progress } from '@ui/primitives/progress';
import Spinner from '@ui/primitives/spinner';
import { Toggle } from '@ui/primitives/toggle';
import { SimpleTooltip } from '@ui/primitives/tooltip';
import { SELECTED_SURFACE_CLASS } from '@ui/styles/card-surface';
import { MetaLine } from '@ui/typography/meta-line';
import { Check, Pause, Play } from 'lucide-react';
import { useTranslations } from 'next-intl';
import type { ReactElement } from 'react';
import type { StudioIdentityVoiceRowProps } from '@/features/studio/props/studio-playground.props';

/**
 * One voice: the round button only previews, the trailing button only selects,
 * so listening never changes the pick.
 */
export default function StudioIdentityVoiceRow({
  gender,
  isDisabled = false,
  isSelected,
  name,
  onSelect,
  previewUrl,
  source,
}: StudioIdentityVoiceRowProps): ReactElement {
  const translate = useTranslations('agent.generationSetup');
  const { currentTime, duration, isErrored, isLoading, isPlaying, toggle } =
    useMediaPlayback({ audioUrl: previewUrl, stopOnUnmount: true });
  const progress = duration ? (currentTime / duration) * 100 : 0;

  return (
    <div
      className={cn(
        'grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-3 rounded-lg border px-3 py-2.5 transition-colors sm:grid-cols-[auto_minmax(0,1fr)_minmax(0,9rem)_auto]',
        isSelected
          ? SELECTED_SURFACE_CLASS
          : 'border-transparent hover:bg-muted/50',
      )}
    >
      <Button
        ariaLabel={
          previewUrl
            ? translate(
                isPlaying ? 'identityVoicePause' : 'identityVoicePreview',
                { label: name },
              )
            : translate('identityNoSample')
        }
        className={cn(
          'size-9 shrink-0 rounded-full',
          isPlaying && 'bg-foreground text-background hover:bg-foreground/90',
        )}
        icon={
          isLoading ? (
            <Spinner size={ComponentSize.SM} />
          ) : isPlaying ? (
            <Pause className="size-4" />
          ) : (
            <Play className="size-4" />
          )
        }
        isDisabled={!previewUrl}
        onClick={toggle}
        size={ButtonSize.ICON}
        variant={ButtonVariant.SECONDARY}
        withWrapper={false}
      />
      <div className="min-w-0">
        <SimpleTooltip label={name}>
          <p className="truncate text-sm font-medium">{name}</p>
        </SimpleTooltip>
        <MetaLine
          as="p"
          isTruncated
          items={[
            gender
              ? translate(
                  gender === 'male'
                    ? 'identityGenderMale'
                    : 'identityGenderFemale',
                )
              : null,
            source,
          ]}
        />
      </div>
      <div className="hidden min-w-0 items-center gap-2 sm:flex">
        {previewUrl ? (
          <>
            <Progress
              aria-label={translate('identityVoiceProgress', { label: name })}
              size="xs"
              value={progress}
            />
            <span className="shrink-0 text-2xs tabular-nums text-muted-foreground">
              {isErrored
                ? translate('identityPreviewFailed')
                : formatDuration(duration || null)}
            </span>
          </>
        ) : (
          <span className="text-2xs text-muted-foreground">
            {translate('identityNoSample')}
          </span>
        )}
      </div>
      <Toggle
        aria-label={translate(
          isSelected ? 'identityVoiceSelected' : 'identityUseVoice',
          { label: name },
        )}
        disabled={isDisabled}
        onPressedChange={onSelect}
        pressed={isSelected}
        size="sm"
        variant="outline"
      >
        {isSelected ? <Check /> : null}
        {translate(isSelected ? 'identityUsing' : 'identityUse')}
      </Toggle>
    </div>
  );
}
