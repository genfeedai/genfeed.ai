'use client';

import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import type { PromptCatalogPrompt } from '@genfeedai/contracts/constants/prompt-catalog.constant';
import { Button } from '@ui/primitives/button';
import { Text } from '@ui/typography/text';
import { Maximize2 } from 'lucide-react';
import Image from 'next/image';
import { useTranslations } from 'next-intl';
import MediaTile from '@/components/media-tile/MediaTile';
import { promptGalleryTitle } from './prompt-gallery.util';
import { usePromptGalleryKind } from './use-prompt-gallery-kind';

interface PromptGalleryTileProps {
  isSelected: boolean;
  /** Without it the tile has no details view: a click uses the prompt. */
  onInspect?: (prompt: PromptCatalogPrompt) => void;
  onUse: (prompt: PromptCatalogPrompt) => void;
  /** Names what the tile holds when "Prompt" is not the right word. */
  kindLabel?: string;
  prompt: PromptCatalogPrompt;
}

/** The shop's picture tile: cover, title and kind, with Details and Use on hover. */
export default function PromptGalleryTile({
  isSelected,
  kindLabel: kindLabelOverride,
  onInspect,
  onUse,
  prompt,
}: PromptGalleryTileProps) {
  const translate = useTranslations('pages.studioPlayground.promptGallery');
  const kindLabel = usePromptGalleryKind();
  const title = promptGalleryTitle(prompt);
  const kind = kindLabelOverride ?? kindLabel(prompt.mediaType);

  return (
    <MediaTile
      actions={
        <>
          {onInspect ? (
            <Button
              ariaLabel={translate('detailsFor', { title })}
              onClick={() => onInspect(prompt)}
              size={ButtonSize.ICON}
              variant={ButtonVariant.SECONDARY}
              withWrapper={false}
            >
              <Maximize2 aria-hidden="true" className="size-3.5" />
            </Button>
          ) : null}
          <Button
            onClick={() => onUse(prompt)}
            size={ButtonSize.SM}
            variant={ButtonVariant.DEFAULT}
          >
            {translate('use')}
          </Button>
        </>
      }
      className="aspect-[4/5]"
      isSelected={isSelected}
      kind={prompt.cover ? kind : undefined}
      onOpen={() => (onInspect ?? onUse)(prompt)}
      testId="prompt-gallery-tile"
      title={title}
    >
      {prompt.cover ? (
        <Image
          alt={translate('exampleAlt', { title })}
          className="object-cover transition-transform duration-500 group-hover/tile:scale-105"
          fill
          sizes="(min-width: 1280px) 25vw, (min-width: 768px) 33vw, 100vw"
          src={prompt.cover}
          unoptimized
        />
      ) : (
        <div className="absolute inset-0 flex flex-col gap-2 p-4">
          <Text variant="eyebrow" size="xs">
            {kind}
          </Text>
          <p className="line-clamp-6 text-sm text-muted-foreground">
            {prompt.text}
          </p>
        </div>
      )}
    </MediaTile>
  );
}
