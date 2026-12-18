'use client';

import { ButtonVariant, CardGap, CardPadding } from '@genfeedai/contracts';
import { cn } from '@genfeedai/helpers/formatting/cn/cn.util';
import { getMediaMasonrySpan } from '@genfeedai/hooks/ui/use-masonry-grid/masonry-windowing.util';
import { getPlatformIcon } from '@helpers/ui/platform-icon/platform-icon.helper';
import type { CollectionOverflowAction } from '@props/ui/collection/collection.props';
import Card from '@ui/card/Card';
import CollectionItemActions from '@ui/collection/CollectionItemActions';
import { MASONRY_MEDIA_HOVER_CLASS } from '@ui/masonry/shared/masonry-hover-motion';
import { Badge } from '@ui/primitives/badge';
import { Button } from '@ui/primitives/button';
import {
  hoverConcealClassName,
  hoverRevealClassName,
} from '@ui/styles/hover-reveal';
import { SELECTED_CARD_CLASS } from '@ui/styles/selected-card';
import { Text } from '@ui/typography/text';
import Image from 'next/image';
import { type ReactNode, useState } from 'react';

interface AdsMediaTileMedia {
  alt: string;
  isVideo?: boolean;
  src: string;
}

export interface AdsMediaTileProps {
  /** Copy of an ad without media; also the tile body when the image fails. */
  body?: string;
  /** Opens the ad. A tile without it is a still picture. */
  onOpen?: () => void;
  openLabel?: string;
  isSelected?: boolean;
  media?: AdsMediaTileMedia | null;
  /** The one visible action, revealed on hover. */
  primaryAction?: ReactNode;
  overflow?: CollectionOverflowAction[];
  platform: string;
  /** Caption's second line on hover; the stat when omitted. */
  detail?: string;
  /** Short text that sits on the media, bottom left: a score, a run length. */
  stat?: ReactNode;
  /** Small tags under the title of a text tile and beside it on the caption. */
  tags?: string[];
  testId: string;
  /** Optional overlay anchored top-right (for example, a selection checkbox). */
  topRight?: ReactNode;
  /** One line above the title: who ran the ad, or where it came from. */
  eyebrow: string;
  title: string;
  /** Badge text on the top-left corner, beside the platform icon. */
  videoLabel?: string;
}

/**
 * One ad on the Ads wall, built like the Library and Trends tiles: media first
 * at its own shape, the platform on the corner, a gradient caption and the
 * actions on hover. An ad with no picture is a text tile at its natural height.
 */
export default function AdsMediaTile({
  body,
  detail,
  eyebrow,
  isSelected = false,
  media,
  onOpen,
  openLabel,
  overflow = [],
  platform,
  primaryAction,
  stat,
  tags = [],
  testId,
  title,
  topRight,
  videoLabel,
}: AdsMediaTileProps) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const [naturalAspect, setNaturalAspect] = useState<string | null>(null);
  const isMediaTile = Boolean(media) && failedSrc !== media?.src;

  const surface =
    isMediaTile && media ? (
      <span className="relative block">
        <span
          className="relative block w-full overflow-hidden bg-muted"
          data-masonry-span={getMediaMasonrySpan(
            Boolean(media.isVideo),
            naturalAspect,
          )}
          style={{ aspectRatio: naturalAspect ?? '4 / 5' }}
        >
          <Image
            alt={media.alt}
            className={cn('object-cover', MASONRY_MEDIA_HOVER_CLASS)}
            data-motion="allow"
            fill
            sizes="(min-width: 1280px) 25vw, (min-width: 768px) 33vw, 100vw"
            src={media.src}
            unoptimized
            onError={() => setFailedSrc(media.src)}
            onLoad={(event) => {
              const { naturalHeight, naturalWidth } = event.currentTarget;
              if (naturalWidth > 0 && naturalHeight > 0) {
                setNaturalAspect(`${naturalWidth} / ${naturalHeight}`);
              }
            }}
          />
        </span>
        <span
          className={cn(
            'pointer-events-none absolute top-2 left-2',
            hoverConcealClassName(),
          )}
        >
          <Badge
            icon={getPlatformIcon(platform, 'size-3.5')}
            shape="pill"
            variant="overlay"
          >
            {media.isVideo ? videoLabel : null}
          </Badge>
        </span>
        {stat ? (
          <span
            className={cn(
              'pointer-events-none absolute bottom-2 left-2 max-w-[calc(100%-1rem)]',
              hoverConcealClassName(),
            )}
          >
            <Badge shape="pill" variant="overlay" className="max-w-full">
              <span className="block truncate">{stat}</span>
            </Badge>
          </span>
        ) : null}
        <span
          className={cn(
            'pointer-events-none absolute inset-x-0 bottom-0 flex flex-col gap-1.5 bg-gradient-to-t from-black/90 via-black/60 to-transparent px-3 pt-14 pb-14 text-white transition-opacity duration-200' /* design-system-allow-content-color -- media overlay */,
            hoverRevealClassName({ isInteractive: false }),
          )}
        >
          <Text
            variant="eyebrow"
            className={
              'truncate text-white/70' /* design-system-allow-content-color -- media overlay */
            }
          >
            {eyebrow}
          </Text>
          <span className="line-clamp-2 text-sm font-medium">{title}</span>
          {detail || stat ? (
            <span
              className={
                'text-xs text-white/70' /* design-system-allow-content-color -- media overlay */
              }
            >
              {detail ?? stat}
            </span>
          ) : null}
        </span>
      </span>
    ) : (
      <span className="flex flex-col gap-2.5 p-3.5 [@media(hover:none)]:pb-14">
        <span className="flex min-w-0 items-center gap-2 pr-7 text-sm text-foreground/80">
          {getPlatformIcon(platform, 'size-4')}
          <span className="truncate">{eyebrow}</span>
        </span>
        <span className="text-sm font-semibold leading-snug text-foreground">
          {title}
        </span>
        {body ? (
          <span className="line-clamp-8 whitespace-pre-line text-sm leading-relaxed text-foreground/80">
            {body}
          </span>
        ) : null}
        <span className="flex flex-wrap items-center gap-2 text-foreground/60">
          {tags.map((tag) => (
            <Badge key={tag} variant="secondary">
              {tag}
            </Badge>
          ))}
          {stat ? <span className="ml-auto text-xs">{stat}</span> : null}
        </span>
      </span>
    );

  return (
    <Card
      padding={CardPadding.NONE}
      gap={CardGap.NONE}
      isInteractive={Boolean(onOpen)}
      className={cn(
        'group group/tile relative overflow-hidden',
        isSelected && SELECTED_CARD_CLASS,
      )}
      data-motion={isSelected ? 'allow' : undefined}
      data-testid={testId}
    >
      {/* The open target and the actions are siblings, never nested. */}
      {onOpen ? (
        <Button
          aria-pressed={isSelected}
          ariaLabel={openLabel}
          className="block w-full text-left"
          onClick={onOpen}
          textTransform="none"
          variant={ButtonVariant.UNSTYLED}
          withWrapper={false}
        >
          {surface}
        </Button>
      ) : (
        surface
      )}

      {topRight}

      <CollectionItemActions
        className={cn(
          'absolute inset-x-0 bottom-0 z-20 w-full px-3 pt-6 pb-3 transition-opacity duration-200',
          !isMediaTile && 'bg-gradient-to-t from-card via-card to-transparent',
          hoverRevealClassName(),
        )}
        overflow={overflow}
        primary={primaryAction}
      />
    </Card>
  );
}
