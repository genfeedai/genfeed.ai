'use client';

import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import { publicAdYouTubeEmbedUrl } from '@genfeedai/integrations/ads';
import type { CollectionOverflowAction } from '@props/ui/collection/collection.props';
import VideoPlayer from '@ui/display/video-player/VideoPlayer';
import { Button } from '@ui/primitives/button';
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@ui/primitives/dialog';
import { ExternalLink, EyeIcon, Sparkles } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';
import { useOptionalDiscoveryRemix } from '@/features/research/remix/DiscoveryRemixProvider';
import AdsMediaTile from './AdsMediaTile';
import type { AdsDiscoveryTileModel } from './useAdsDiscovery';

interface UseAdsDiscoveryTilesProps {
  brandId: string;
  isWatching: boolean;
  tiles: readonly AdsDiscoveryTileModel[];
  onWatch: (
    input: NonNullable<AdsDiscoveryTileModel['advertiser']['watchInput']>,
  ) => Promise<boolean>;
}

/**
 * The saved competitor creatives found by the page search, as tiles of the
 * same wall as the page's own ads. A video opens in a dialog; Remix, Watch and
 * the archive links sit on the tile like every other tile action.
 */
export function useAdsDiscoveryTiles({
  brandId,
  isWatching,
  onWatch,
  tiles,
}: UseAdsDiscoveryTilesProps) {
  const translate = useTranslations('pages.adsResearch.discovery');
  const translateAds = useTranslations('pages.adsResearch');
  const locale = useLocale();
  const remix = useOptionalDiscoveryRemix();
  const [watched, setWatched] = useState<readonly string[]>([]);
  const [opened, setOpened] = useState<AdsDiscoveryTileModel | null>(null);

  const elements = tiles.map((tile) => {
    const { advertiser, sample } = tile;
    const image = sample.imageUrls[0];
    const videoUrl = sample.videoUrls[0];
    const isVideo = sample.mediaType === 'video' || Boolean(videoUrl);
    const title = sample.headline || advertiser.name;
    const observed =
      sample.observedAt &&
      Number.isFinite(Date.parse(sample.observedAt)) &&
      Date.parse(sample.observedAt) <= Date.now()
        ? translate('observedAt', {
            date: new Intl.DateTimeFormat(locale, {
              dateStyle: 'medium',
            }).format(new Date(sample.observedAt)),
          })
        : null;
    const freshness = translate(
      sample.freshness === 'saved'
        ? 'savedFreshness'
        : sample.freshness === 'stale'
          ? 'staleFreshness'
          : 'unknownFreshness',
    );
    const isRemixable = Boolean(
      brandId &&
        sample.adPerformanceId &&
        sample.freshness === 'saved' &&
        remix &&
        remix.status !== 'preparing',
    );
    const isWatched = watched.includes(advertiser.id);
    const creativeUrl = sample.archiveUrl ?? sample.mediaUrls[0];
    const overflow: CollectionOverflowAction[] = [];
    if (advertiser.watchInput) {
      const watchInput = advertiser.watchInput;
      overflow.push({
        id: 'watch',
        isDisabled: isWatching || isWatched,
        label: translate(isWatched ? 'watching' : 'watch'),
        icon: <EyeIcon className="size-4" />,
        onSelect: () => {
          void onWatch(watchInput).then((isAdded) => {
            if (isAdded) {
              setWatched((previous) => [...previous, advertiser.id]);
            }
          });
        },
      });
    }
    if (creativeUrl) {
      overflow.push({
        href: creativeUrl,
        icon: <ExternalLink className="size-4" />,
        id: 'view-creative',
        isExternal: true,
        label: translate(sample.archiveUrl ? 'viewCreative' : 'viewMedia'),
      });
    }

    return (
      <AdsMediaTile
        key={tile.key}
        body={
          sample.mediaType === 'video' && !videoUrl
            ? translate('videoPreviewUnavailable')
            : undefined
        }
        eyebrow={advertiser.name}
        media={image ? { alt: title, isVideo, src: image } : null}
        onOpen={videoUrl ? () => setOpened(tile) : undefined}
        overflow={overflow}
        platform={advertiser.platforms[0] ?? 'meta'}
        primaryAction={
          <Button
            className="w-full"
            icon={<Sparkles className="size-3.5" />}
            isDisabled={!isRemixable}
            label={translate('remix')}
            onClick={() => {
              if (sample.adPerformanceId && remix) {
                void remix.openRemix({
                  adPerformanceId: sample.adPerformanceId,
                  kind: 'public_ad',
                });
              }
            }}
            size={ButtonSize.SM}
            variant={
              isRemixable ? ButtonVariant.DEFAULT : ButtonVariant.SECONDARY
            }
            wrapperClassName="flex-1"
          />
        }
        detail={observed ? `${freshness} · ${observed}` : freshness}
        stat={sample.freshness === 'saved' && observed ? observed : freshness}
        testId={`ads-discovery-tile-${sample.id}`}
        title={title}
        videoLabel={translateAds('videoBadge')}
      />
    );
  });

  const embedUrl = opened?.sample.videoUrls[0]
    ? publicAdYouTubeEmbedUrl(opened.sample.videoUrls[0])
    : undefined;
  const dialog = (
    <Dialog
      open={opened !== null}
      onOpenChange={(isOpen) => {
        if (!isOpen) setOpened(null);
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {opened?.sample.headline || opened?.advertiser.name}
          </DialogTitle>
        </DialogHeader>
        <DialogBody>
          {opened && embedUrl ? (
            <iframe
              src={embedUrl}
              title={translate('videoPreview')}
              className="aspect-video w-full rounded-md border-0"
              allow="encrypted-media; picture-in-picture; fullscreen"
              allowFullScreen
              referrerPolicy="strict-origin-when-cross-origin"
            />
          ) : opened?.sample.videoUrls[0] ? (
            <VideoPlayer
              src={opened.sample.videoUrls[0]}
              thumbnail={opened.sample.imageUrls[0]}
              mediaProps={{ poster: opened.sample.imageUrls[0] }}
              className="w-full overflow-hidden rounded-md"
              ariaLabel={translate('videoPreview')}
              config={{
                autoPlay: true,
                controls: true,
                loop: false,
                muted: false,
                playsInline: true,
                preload: 'none',
              }}
            />
          ) : null}
        </DialogBody>
      </DialogContent>
    </Dialog>
  );

  return { dialog, tiles: elements };
}
