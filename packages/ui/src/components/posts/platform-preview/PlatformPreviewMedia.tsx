'use client';

import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import { resolveChannelMediaLimits } from '@genfeedai/contracts/api-types/contracts/channel-media-limits.contract';
import { getPlatformPreviewLimit } from '@genfeedai/contracts/constants/platform-limits.constant';
import { cn } from '@genfeedai/helpers/formatting/cn/cn.util';
import type {
  PlatformPreviewMedia,
  PlatformPreviewMediaGridProps,
  PlatformPreviewMediaTileProps,
} from '@genfeedai/props/components/platform-preview.props';
import VideoPlayer from '@ui/display/video-player/VideoPlayer';
import { PreviewPresentation } from '@ui/posts/platform-preview/PlatformPreview.context';
import {
  resolvePreviewPlatform,
  UNASSIGNED_PREVIEW_PLATFORM,
} from '@ui/posts/platform-preview/PlatformPreview.data';
import { Button } from '@ui/primitives/button';
import { ChevronLeft, ChevronRight, Play } from 'lucide-react';
import Image from 'next/image';
import { useTranslations } from 'next-intl';
import { useCallback, useContext, useRef, useState } from 'react';

function parseMediaAspect(aspect: string): number | undefined {
  const [width, height] = aspect.split(':').map(Number);
  return width && height ? width / height : undefined;
}

export function MediaTile({
  item,
  index,
  className,
  animatedConsequence,
  fallbackAspect,
  intrinsic = false,
}: PlatformPreviewMediaTileProps) {
  const translate = useTranslations('ui.platformPreview');
  const { renderMedia, presentation, mediaMaxHeight } =
    useContext(PreviewPresentation);
  const [isPlaybackRequested, setIsPlaybackRequested] = useState(false);
  const [loadedAspect, setLoadedAspect] = useState<number>();
  const isVideo = item.kind === 'video' || item.kind === 'short_video';
  // Intrinsic tiles follow the media: the size read from the loaded file wins,
  // then the stored dimensions, then (video only) the platform's own format.
  const storedAspect =
    item.width && item.height ? item.width / item.height : undefined;
  const tileAspect = intrinsic
    ? (loadedAspect ??
      storedAspect ??
      (isVideo || presentation === 'media' ? fallbackAspect : undefined))
    : undefined;
  const src = item.thumbnailUrl ?? item.url;
  const label = item.kind.replace('_', ' ');
  const consequence = item.isAnimated ? animatedConsequence : undefined;

  return (
    <div
      className={cn(
        'relative flex items-center justify-center overflow-hidden rounded-lg bg-muted text-xs text-muted-foreground',
        intrinsic && !tileAspect && 'aspect-square',
        consequence ? 'ring-1 ring-warning/50' : undefined,
        className,
      )}
      style={
        tileAspect
          ? {
              aspectRatio: tileAspect,
              ...(presentation === 'media' && mediaMaxHeight
                ? {
                    // As wide as its full height needs, so what sits beside it
                    // stays close to a narrow picture.
                    maxWidth: '100%',
                    width: `calc(${mediaMaxHeight} * ${tileAspect})`,
                  }
                : intrinsic && mediaMaxHeight
                  ? {
                      marginInline: 'auto',
                      maxHeight: mediaMaxHeight,
                      maxWidth: `calc(${mediaMaxHeight} * ${tileAspect})`,
                      // Auto margins stop a flex parent from stretching it.
                      width: '100%',
                    }
                  : undefined),
            }
          : undefined
      }
      onLoadCapture={(event) => {
        const image = event.target;
        if (
          intrinsic &&
          image instanceof HTMLImageElement &&
          image.naturalWidth &&
          image.naturalHeight
        )
          setLoadedAspect(image.naturalWidth / image.naturalHeight);
      }}
      onLoadedMetadataCapture={(event) => {
        const video = event.target;
        if (
          intrinsic &&
          video instanceof HTMLVideoElement &&
          video.videoWidth &&
          video.videoHeight
        )
          setLoadedAspect(video.videoWidth / video.videoHeight);
      }}
      data-testid={`platform-preview-media-${item.id}`}
    >
      {renderMedia ? (
        renderMedia(item, index)
      ) : isVideo &&
        item.url &&
        presentation === 'compact' &&
        !isPlaybackRequested ? (
        <Button
          ariaLabel={item.alt ?? translate('videoAlt', { count: index + 1 })}
          className="absolute inset-0 size-full rounded-none"
          onClick={() => setIsPlaybackRequested(true)}
          variant={ButtonVariant.UNSTYLED}
          withWrapper={false}
        >
          {item.thumbnailUrl ? (
            <Image
              src={item.thumbnailUrl}
              alt=""
              fill
              sizes="320px"
              className="object-contain"
            />
          ) : null}
          <span className="relative flex size-10 items-center justify-center rounded-full bg-background/80 text-foreground shadow-border">
            <Play className="size-5" />
          </span>
        </Button>
      ) : isVideo && item.url ? (
        <VideoPlayer
          src={item.url}
          thumbnail={item.thumbnailUrl}
          mediaClassName="object-contain"
          mediaProps={{
            autoPlay: presentation === 'compact' && isPlaybackRequested,
          }}
          ariaLabel={item.alt ?? translate('videoAlt', { count: index + 1 })}
        />
      ) : src ? (
        <Image
          src={src}
          alt={item.alt ?? translate('mediaAlt', { count: index + 1 })}
          fill
          sizes={
            presentation === 'media'
              ? '(max-width: 768px) 100vw, 50vw'
              : '(max-width: 768px) 100vw, 360px'
          }
          className="object-cover outline-media"
        />
      ) : (
        <span className="capitalize">{label}</span>
      )}
      {isVideo && !item.url ? (
        <span
          className={
            'absolute inset-0 flex items-center justify-center bg-black/20 text-white' /* design-system-allow-content-color -- media overlay */
          }
        >
          <Play className="size-5" />
        </span>
      ) : null}
      <div className="absolute bottom-2 left-2 flex flex-wrap gap-1">
        {item.isAnimated ? (
          <span
            className={
              'rounded bg-black/70 px-1.5 py-0.5 text-2xs font-medium text-white' /* design-system-allow-content-color -- media overlay */
            }
          >
            {translate('animated')}
          </span>
        ) : null}
        {item.durationLabel ? (
          <span
            className={
              'rounded bg-black/70 px-1.5 py-0.5 text-2xs font-medium text-white' /* design-system-allow-content-color -- media overlay */
            }
          >
            {item.durationLabel}
          </span>
        ) : null}
      </div>
      {consequence ? (
        <span className="absolute inset-x-0 bottom-0 bg-warning/90 px-2 py-1 text-left text-2xs font-medium leading-tight text-warning-foreground">
          {consequence}
        </span>
      ) : null}
    </div>
  );
}

/**
 * A swipeable slide strip: one slide per view, scroll-snapped, with previous
 * and next arrows, a "1/5" counter and a dot per slide. Mirrors how a carousel
 * post reads in the feed instead of laying every slide out in a column.
 */
export function MediaCarousel({
  animatedConsequence,
  className,
  items,
  overflowCount = 0,
  showThumbnails = false,
}: {
  animatedConsequence?: string;
  className?: string;
  items: PlatformPreviewMedia[];
  overflowCount?: number;
  /** Lists every slide as a picture under the carousel. */
  showThumbnails?: boolean;
}) {
  const translate = useTranslations('ui.platformPreview');
  const trackRef = useRef<HTMLDivElement>(null);
  const [index, setIndex] = useState(0);
  const slideKeys = [
    ...items.map((item) => item.id),
    ...(overflowCount > 0 ? ['overflow'] : []),
  ];
  const total = slideKeys.length;

  const goTo = useCallback((next: number) => {
    const track = trackRef.current;
    if (!track) {
      return;
    }
    track.scrollTo({ behavior: 'auto', left: next * track.clientWidth });
  }, []);

  const syncIndex = useCallback(() => {
    const track = trackRef.current;
    if (!track || track.clientWidth === 0) {
      return;
    }
    setIndex(Math.round(track.scrollLeft / track.clientWidth));
  }, []);

  return (
    <div className="flex flex-col gap-2">
      <div
        aria-label={translate('carouselLabel')}
        aria-roledescription="carousel"
        className={cn('relative overflow-hidden rounded-lg', className)}
        role="group"
      >
        <div
          className="flex snap-x snap-mandatory overflow-x-auto [scrollbar-width:none]! [&::-webkit-scrollbar]:hidden"
          data-testid="preview-carousel-track"
          onScroll={syncIndex}
          ref={trackRef}
        >
          {items.map((item, itemIndex) => (
            <MediaTile
              key={item.id}
              item={item}
              index={itemIndex}
              animatedConsequence={animatedConsequence}
              className="aspect-[4/5] w-full shrink-0 snap-center rounded-none"
            />
          ))}
          {overflowCount > 0 ? (
            <div className="flex aspect-[4/5] w-full shrink-0 snap-center items-center justify-center bg-muted text-xs font-medium text-foreground/70">
              {translate('moreMedia', { count: overflowCount })}
            </div>
          ) : null}
        </div>
        {total > 1 ? (
          <>
            <span
              className={
                'absolute right-3 top-3 rounded-full bg-black/60 px-2 py-0.5 text-2xs font-medium tabular-nums text-white' /* design-system-allow-content-color -- media overlay */
              }
              data-testid="preview-carousel-counter"
            >
              {translate('carouselPosition', { current: index + 1, total })}
            </span>
            {index > 0 ? (
              <Button
                ariaLabel={translate('carouselPrevious')}
                className="absolute left-2 top-1/2 -translate-y-1/2"
                icon={<ChevronLeft className="size-4" />}
                onClick={() => goTo(index - 1)}
                size={ButtonSize.MICRO}
                variant={ButtonVariant.OVERLAY}
                withWrapper={false}
              />
            ) : null}
            {index < total - 1 ? (
              <Button
                ariaLabel={translate('carouselNext')}
                className="absolute right-2 top-1/2 -translate-y-1/2"
                icon={<ChevronRight className="size-4" />}
                onClick={() => goTo(index + 1)}
                size={ButtonSize.MICRO}
                variant={ButtonVariant.OVERLAY}
                withWrapper={false}
              />
            ) : null}
            <div
              aria-hidden="true"
              className="absolute inset-x-0 bottom-2 flex justify-center gap-1"
            >
              {slideKeys.map((slideKey, dotIndex) => (
                <span
                  className={cn(
                    'size-1.5 rounded-full',
                    dotIndex === index ? 'bg-primary' : 'bg-foreground/40',
                  )}
                  key={slideKey}
                />
              ))}
            </div>
          </>
        ) : null}
      </div>
      {showThumbnails && items.length > 1 ? (
        <MediaCarouselThumbnails
          activeIndex={index}
          items={items}
          onSelect={goTo}
        />
      ) : null}
    </div>
  );
}

/**
 * Every slide of a carousel as a small picture, so the whole post can be seen
 * at once and a slide opened with one click. Wraps instead of scrolling.
 */
function MediaCarouselThumbnails({
  activeIndex,
  items,
  onSelect,
}: {
  activeIndex: number;
  items: PlatformPreviewMedia[];
  onSelect: (index: number) => void;
}) {
  const translate = useTranslations('ui.platformPreview');

  return (
    <ul
      className="flex flex-wrap gap-1.5"
      data-testid="preview-carousel-thumbnails"
    >
      {items.map((item, itemIndex) => {
        const isVideo = item.kind === 'video' || item.kind === 'short_video';
        const src = item.thumbnailUrl ?? (isVideo ? undefined : item.url);
        const isActive = itemIndex === activeIndex;

        return (
          <li key={item.id}>
            <Button
              ariaLabel={translate('carouselSlide', { number: itemIndex + 1 })}
              aria-current={isActive ? 'true' : undefined}
              className={cn(
                'relative size-14 overflow-hidden rounded-md bg-muted',
                isActive
                  ? 'ring-2 ring-primary'
                  : 'opacity-70 hover:opacity-100',
              )}
              onClick={() => onSelect(itemIndex)}
              variant={ButtonVariant.UNSTYLED}
              withWrapper={false}
            >
              {src ? (
                <Image
                  alt=""
                  className="object-cover"
                  fill
                  sizes="56px"
                  src={src}
                />
              ) : null}
              {isVideo ? (
                <Play
                  aria-hidden="true"
                  className={
                    'absolute bottom-1 left-1 size-3.5 fill-white text-white drop-shadow' /* design-system-allow-content-color -- play mark over media */
                  }
                />
              ) : null}
            </Button>
          </li>
        );
      })}
    </ul>
  );
}

export default function MediaGrid({
  target,
  variant = 'grid',
}: PlatformPreviewMediaGridProps) {
  const translate = useTranslations('ui.platformPreview');
  const { isPublished, presentation } = useContext(PreviewPresentation);
  const platform = resolvePreviewPlatform(target.platform);
  const aspect = platform
    ? getPlatformPreviewLimit(platform)?.mediaAspect
    : undefined;
  const fallbackAspect = aspect ? parseMediaAspect(aspect) : undefined;
  const maxItems = target.capability
    ? resolveChannelMediaLimits(target.capability, target.media).maxItems
    : undefined;
  const visibleMedia = maxItems
    ? target.media.slice(0, maxItems)
    : target.media;
  const overflowCount =
    maxItems && target.media.length > maxItems
      ? target.media.length - maxItems
      : 0;
  const animated = target.capability?.media.animated;
  const animatedConsequence = animated?.supported
    ? undefined
    : animated?.consequence;

  if (target.media.length === 0) {
    // A live post already had its media; only a draft can still be missing it.
    if (!isPublished && (target.capability?.media.minItems ?? 0) > 0) {
      return (
        <div
          className={cn(
            'mt-3 flex items-center justify-center rounded-lg border border-dashed border-border bg-muted/40 text-sm text-muted-foreground',
            variant === 'vertical' ? 'aspect-[9/16]' : 'aspect-video',
          )}
        >
          {translate('mediaRequired')}
        </div>
      );
    }

    return null;
  }

  if (variant === 'vertical') {
    return (
      <div data-testid="preview-media" data-media-aspect={aspect}>
        <MediaTile
          item={visibleMedia[0]}
          index={0}
          animatedConsequence={animatedConsequence}
          className="aspect-[9/16]"
        />
      </div>
    );
  }

  if (variant === 'video') {
    return (
      <div
        className="mt-3"
        data-testid="preview-media"
        data-media-aspect={aspect}
      >
        <MediaTile
          item={visibleMedia[0]}
          index={0}
          animatedConsequence={animatedConsequence}
          className="aspect-video"
        />
      </div>
    );
  }

  // A carousel keeps its slides in publishing order, one per view, swipeable,
  // so a five-slide post reads like the feed shows it.
  if (
    (variant === 'square' || target.platform === UNASSIGNED_PREVIEW_PLATFORM) &&
    visibleMedia.length > 1
  ) {
    return (
      <div
        data-testid="preview-media"
        data-media-aspect={aspect}
        data-media-layout="carousel"
      >
        <MediaCarousel
          animatedConsequence={animatedConsequence}
          items={visibleMedia}
          overflowCount={overflowCount}
          showThumbnails={presentation !== 'compact'}
        />
      </div>
    );
  }

  const gridClassName =
    variant === 'square'
      ? 'grid-cols-1'
      : visibleMedia.length === 1
        ? 'grid-cols-1'
        : 'grid-cols-2';

  return (
    <div
      className={cn('grid gap-1.5', gridClassName)}
      data-testid="preview-media"
      data-media-aspect={aspect}
    >
      {visibleMedia.map((item, index) => (
        <MediaTile
          key={item.id}
          item={item}
          index={index}
          animatedConsequence={animatedConsequence}
          fallbackAspect={fallbackAspect}
          intrinsic={visibleMedia.length === 1}
          className={
            visibleMedia.length === 1
              ? undefined
              : variant === 'square'
                ? 'aspect-square'
                : // No minimum height: it would widen the tile past its column.
                  'aspect-video'
          }
        />
      ))}
      {overflowCount > 0 ? (
        <div className="flex min-h-20 items-center justify-center rounded-lg bg-muted text-xs font-medium text-foreground/70">
          {translate('moreMedia', { count: overflowCount })}
        </div>
      ) : null}
    </div>
  );
}
