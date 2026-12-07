'use client';

import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import type { PromptCatalogPrompt } from '@genfeedai/contracts/constants/prompt-catalog.constant';
import { cn } from '@genfeedai/helpers/formatting/cn/cn.util';
import { Button } from '@ui/primitives/button';
import { hoverRevealClassName } from '@ui/styles/hover-reveal';
import { SELECTED_CARD_CLASS } from '@ui/styles/selected-card';
import { Maximize2 } from 'lucide-react';
import Image from 'next/image';
import { useTranslations } from 'next-intl';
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
    // ui-guard-allow:clickable-element -- pointer shortcut that opens the details panel; the Details button is the keyboard path
    <div
      className={cn(
        'group group/tile relative aspect-[4/5] w-full cursor-pointer overflow-hidden rounded-card bg-card shadow-border',
        isSelected && SELECTED_CARD_CLASS,
      )}
      data-masonry-item="true"
      data-testid="prompt-gallery-tile"
      onClick={(event) => {
        if (event.target instanceof Element && event.target.closest('button')) {
          return;
        }
        (onInspect ?? onUse)(prompt);
      }}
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
          <span className="text-xs font-medium uppercase tracking-label text-muted-foreground">
            {kind}
          </span>
          <p className="line-clamp-6 text-sm text-muted-foreground">
            {prompt.text}
          </p>
        </div>
      )}
      <div
        className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/90 via-black/60 to-transparent px-4 pb-4 pt-12 text-white" /* design-system-allow-content-color -- media overlay */
      >
        <h3 className="line-clamp-2 text-sm font-semibold">{title}</h3>
        {prompt.cover ? (
          <p
            className="mt-1 truncate text-xs text-white/60" /* design-system-allow-content-color -- media overlay */
          >
            {kind}
          </p>
        ) : null}
      </div>
      <div
        className={cn(
          'absolute right-2 top-2 z-20 flex gap-1 transition-opacity duration-200',
          hoverRevealClassName({ focus: 'within' }),
        )}
      >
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
      </div>
    </div>
  );
}
