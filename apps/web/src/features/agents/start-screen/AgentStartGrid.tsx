'use client';

import { ButtonVariant } from '@genfeedai/contracts';
import { cn } from '@genfeedai/helpers/formatting/cn/cn.util';
import { useIsPageLoaded } from '@genfeedai/hooks/ui/use-is-page-loaded/use-is-page-loaded';
import {
  getMediaMasonrySpan,
  parseAspectRatio,
} from '@genfeedai/hooks/ui/use-masonry-grid/masonry-windowing.util';
import Masonry from '@ui/display/masonry/Masonry';
import { MASONRY_MEDIA_HOVER_CLASS } from '@ui/masonry/shared/masonry-hover-motion';
import { Button } from '@ui/primitives/button';
import { Skeleton } from '@ui/primitives/skeleton';
import { SimpleTooltip } from '@ui/primitives/tooltip';
import Image from 'next/image';
import MediaTile from '@/components/media-tile/MediaTile';
import type {
  AgentStartGridProps,
  AgentStartPicture,
} from '@/features/agents/props/agent-start-screen.props';

const GRID_GAP = 4;
const MAX_COLUMNS = 4;
/** From this shape on, the title would cover most of a one-column picture. */
const WIDE_RATIO = 3 / 2;

function getKey({ id }: AgentStartPicture): string {
  return id;
}

function getAspectRatio({ aspectRatio }: AgentStartPicture): string {
  return aspectRatio;
}

function getSpan({ aspectRatio }: AgentStartPicture): number {
  const isWide = (parseAspectRatio(aspectRatio) ?? 1) >= WIDE_RATIO;
  return getMediaMasonrySpan(isWide, aspectRatio);
}

/** The Library's masonry, each picture at its own shape and one press away. */
export function AgentStartGrid({
  isLoading = false,
  onSend,
  pictures,
}: AgentStartGridProps) {
  // The pictures are megabytes: the page's own code goes first.
  const isPageLoaded = useIsPageLoaded();

  const renderTile = ({
    aspectRatio,
    description,
    focus,
    label,
    pictureUrl,
    prompt,
  }: AgentStartPicture) =>
    isLoading ? (
      <Skeleton className="w-full rounded-card" style={{ aspectRatio }} />
    ) : (
      <MediaTile kind={description} testId="agent-start-card" title={label}>
        <div
          className="relative w-full overflow-hidden bg-muted"
          style={{ aspectRatio }}
        >
          {isPageLoaded ? (
            <Image
              alt=""
              className={cn('object-cover', MASONRY_MEDIA_HOVER_CLASS)}
              data-motion="allow"
              fill
              loading="lazy"
              sizes="(min-width: 1024px) 34rem, 100vw"
              src={pictureUrl}
              style={focus ? { objectPosition: focus } : undefined}
              // Trend pictures come from any social network's own host.
              unoptimized
            />
          ) : null}
        </div>
        <SimpleTooltip
          contentClassName="line-clamp-4 max-w-xs whitespace-normal break-words text-left leading-snug"
          label={description ?? label}
          position="top"
        >
          <Button
            ariaLabel={label}
            className="absolute inset-0 z-10 size-full rounded-card focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
            onClick={() => onSend(prompt)}
            variant={ButtonVariant.UNSTYLED}
            withWrapper={false}
          />
        </SimpleTooltip>
      </MediaTile>
    );

  return (
    <Masonry
      gap={GRID_GAP}
      getItemAspectRatio={getAspectRatio}
      getItemKey={getKey}
      getItemSpan={getSpan}
      isList={!isLoading}
      items={pictures}
      maxColumns={MAX_COLUMNS}
      renderItem={renderTile}
    />
  );
}
