'use client';

import { ButtonVariant } from '@genfeedai/contracts';
import type { IMetadata } from '@genfeedai/contracts/interfaces';
import { formatDuration } from '@genfeedai/helpers';
import type { ModalGalleryItemMusicProps } from '@genfeedai/props/modals/modal-gallery.props';
import Card from '@ui/card/Card';
import MediaPlayer from '@ui/media-player/MediaPlayer';
import { Button } from '@ui/primitives/button';
import { Music } from 'lucide-react';
import { useIngredientMediaUrl } from '@/hooks/media/use-ingredient-media-url';

export default function ModalGalleryItemMusic({
  music,
  isSelected,
  onSelect,
}: ModalGalleryItemMusicProps) {
  const metadata =
    typeof music.metadata === 'object' && music.metadata
      ? (music.metadata as IMetadata)
      : null;
  const metadataLabel = metadata?.label;
  const audioUrl = useIngredientMediaUrl(music);

  return (
    <Card className="relative" isInteractive isSelected={isSelected}>
      <div className="flex items-center gap-3">
        <Button
          aria-pressed={isSelected}
          className="flex min-w-0 flex-1 items-center gap-3 text-left"
          onClick={() => onSelect(music)}
          type="button"
          variant={ButtonVariant.UNSTYLED}
          withWrapper={false}
        >
          <div
            className={`size-12 rounded-full flex items-center justify-center ${
              isSelected ? 'bg-primary/20' : 'bg-muted'
            }`}
          >
            <Music
              className={`text-xl ${
                isSelected ? 'text-primary' : 'text-foreground/50'
              }`}
            />
          </div>

          <div className="flex-1 min-w-0">
            <h4 className="font-medium truncate">
              {metadataLabel || 'Untitled'}
            </h4>

            {music.metadataDuration && (
              <p className="text-xs text-foreground/60">
                {formatDuration(music.metadataDuration)}
              </p>
            )}
          </div>
        </Button>

        <MediaPlayer
          src={audioUrl}
          label={metadataLabel || 'Untitled'}
          stopOnUnmount
        />
      </div>
    </Card>
  );
}
