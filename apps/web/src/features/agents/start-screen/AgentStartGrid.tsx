'use client';

import { useIsPageLoaded } from '@genfeedai/hooks/ui/use-is-page-loaded/use-is-page-loaded';
import {
  getMediaMasonrySpan,
  parseAspectRatio,
} from '@genfeedai/hooks/ui/use-masonry-grid/masonry-windowing.util';
import Masonry from '@ui/display/masonry/Masonry';
import { Skeleton } from '@ui/primitives/skeleton';
import { useState } from 'react';
import type {
  AgentStartGridProps,
  AgentStartPicture,
} from '@/features/agents/props/agent-start-screen.props';
import { AgentStartTile } from './AgentStartTile';

/** Shown at least; the pictures after these only close holes. */
const MIN_PICTURES = 8;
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

/**
 * The Library's masonry, each picture one press away and at its own shape. Only
 * the last of each column gives way, so the columns end on one line.
 */
export function AgentStartGrid({
  isLoading = false,
  onSend,
  pictures,
}: AgentStartGridProps) {
  // The pictures are megabytes: the page's own code goes first.
  const isPageLoaded = useIsPageLoaded();
  // A picture whose file is gone leaves, and the wall closes up.
  const [failedIds, setFailedIds] = useState<readonly string[]>([]);

  const renderTile = (picture: AgentStartPicture) =>
    isLoading ? (
      <Skeleton
        className="h-full w-full rounded-card"
        style={{ aspectRatio: picture.aspectRatio }}
      />
    ) : (
      <AgentStartTile
        isPageLoaded={isPageLoaded}
        onPictureError={() => setFailedIds((ids) => [...ids, picture.id])}
        onSend={onSend}
        picture={picture}
      />
    );

  return (
    <Masonry
      evenEndMinItems={MIN_PICTURES}
      getItemAspectRatio={getAspectRatio}
      getItemKey={getKey}
      getItemSpan={getSpan}
      isList={!isLoading}
      items={pictures.filter(({ id }) => !failedIds.includes(id))}
      renderItem={renderTile}
    />
  );
}
