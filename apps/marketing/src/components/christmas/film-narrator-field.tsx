'use client';
import { ButtonSize, ButtonVariant, ComponentSize } from '@genfeedai/contracts';
import { cdnAsset } from '@helpers/media/cdn/cdn.helper';
import { useMediaPlayback } from '@ui/media-player/media-playback';
import { Button } from '@ui/primitives/button';
import { OptionTile, OptionTileGroup } from '@ui/primitives/option-tile';
import Spinner from '@ui/primitives/spinner';
import type { MarketingLocale } from '@website-src/i18n/locale-codes';
import { Pause, Play } from 'lucide-react';
import { filmCopy } from './film-copy';
import { narrators } from './film-questions';

export interface FilmNarratorFieldProps {
  locale: MarketingLocale;
  value: string;
  onChange: (voiceId: string) => void;
}

/** Plays a sample without picking the voice. */
function SampleButton({ label, url }: { label: string; url: string }) {
  const { isLoading, isPlaying, toggle } = useMediaPlayback({
    audioUrl: url,
    stopOnUnmount: true,
  });
  return (
    <Button
      ariaLabel={label}
      className="size-11 shrink-0 rounded-full"
      icon={
        isLoading ? (
          <Spinner size={ComponentSize.SM} />
        ) : isPlaying ? (
          <Pause className="size-4" />
        ) : (
          <Play className="size-4" />
        )
      }
      onClick={toggle}
      size={ButtonSize.ICON}
      type="button"
      variant={ButtonVariant.SECONDARY}
      withWrapper={false}
    />
  );
}

export default function FilmNarratorField({
  locale,
  value,
  onChange,
}: FilmNarratorFieldProps) {
  const { t } = filmCopy(locale);
  return (
    <div className="space-y-2">
      <p className="text-sm font-medium">{t('narrator')}</p>
      <OptionTileGroup
        ariaLabel={t('narrator')}
        columns={1}
        value={value}
        onValueChange={onChange}
      >
        {narrators(locale).map((voice) => (
          <div key={voice.id} className="flex items-center gap-2">
            <OptionTile
              value={voice.id}
              title={voice.name}
              description={voice.description}
            />
            <SampleButton
              label={`${t('playSample')}: ${voice.name}`}
              url={cdnAsset(
                `/assets/events/christmas/film/narrators/${locale}-${voice.slug}.mp3`,
              )}
            />
          </div>
        ))}
      </OptionTileGroup>
    </div>
  );
}
