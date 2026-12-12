'use client';

import { ButtonVariant, ComponentSize } from '@genfeedai/contracts';
import type { EventLook } from '@genfeedai/contracts/constants';
import { cn } from '@genfeedai/helpers';
import type { ImageLightboxItem } from '@genfeedai/props/layout/image-lightbox.props';
import Masonry from '@ui/display/masonry/Masonry';
import ImageLightbox from '@ui/layouts/lightbox/ImageLightbox';
import { Button } from '@ui/primitives/button';
import Spinner from '@ui/primitives/spinner';
import type { ChristmasCopy } from '@website-src/i18n/copy/christmas-types';
import { useState } from 'react';
import type { EventCheckoutPhoto } from './christmas-api';
import { lookText } from './christmas-format';
import ChristmasTile from './christmas-tile';

export interface ChristmasRevealProps {
  copy: ChristmasCopy;
  looks: readonly EventLook[];
  photos: readonly EventCheckoutPhoto[];
}

const photoKey = (photo: Pick<EventCheckoutPhoto, 'lookKey' | 'position'>) =>
  `${photo.lookKey}:${photo.position}`;

/**
 * The photos of an order as they are made: a festive placeholder per photo
 * that turns into the picture the moment it is ready, tap to see it full size.
 * Every poll signs the photo links again, so a photo keeps the first link it
 * showed; swapping the source would reload a picture that is already on screen.
 */
export default function ChristmasReveal({
  copy,
  looks,
  photos,
}: ChristmasRevealProps): React.ReactElement {
  const [urls, setUrls] = useState<Readonly<Record<string, string>>>({});
  const [loaded, setLoaded] = useState<Readonly<Record<string, boolean>>>({});
  const [viewerIndex, setViewerIndex] = useState<number | null>(null);

  // Remember the first link of each photo as it turns ready.
  const fresh = photos.filter((photo) => photo.url && !urls[photoKey(photo)]);
  if (fresh.length > 0) {
    setUrls({
      ...urls,
      ...Object.fromEntries(
        fresh.map((photo) => [photoKey(photo), photo.url as string]),
      ),
    });
  }

  const labelOf = (lookKey: string) => {
    const look = looks.find((candidate) => candidate.key === lookKey);
    return look ? lookText(copy, look).label : lookKey;
  };
  const viewable = photos.filter((photo) => urls[photoKey(photo)]);
  const viewerItems: ImageLightboxItem[] = viewable.map((photo) => ({
    alt: labelOf(photo.lookKey),
    height: photo.height ?? undefined,
    src: urls[photoKey(photo)],
    width: photo.width ?? undefined,
  }));

  return (
    <>
      <div className="mt-6">
        <Masonry maxColumns={3} minColumnWidth={150}>
          {photos.map((photo) => {
            const key = photoKey(photo);
            const url = urls[key];
            const label = labelOf(photo.lookKey);
            if (url) {
              const index = viewable.findIndex(
                (candidate) => photoKey(candidate) === key,
              );
              return (
                <div
                  className="relative aspect-[4/5] overflow-hidden rounded-xl bg-card"
                  key={key}
                >
                  <Button
                    className="block size-full cursor-zoom-in"
                    onClick={() => setViewerIndex(index)}
                    type="button"
                    variant={ButtonVariant.UNSTYLED}
                    withWrapper={false}
                  >
                    {/* Signed, short-lived URLs from the events API: not optimizable by the image loader. */}
                    {/* biome-ignore lint/performance/noImgElement: signed URL */}
                    <img
                      alt={label}
                      className={cn(
                        'size-full object-cover transition-all duration-700 motion-reduce:transition-none',
                        loaded[key]
                          ? 'scale-100 opacity-100'
                          : 'scale-105 opacity-0',
                      )}
                      height={photo.height ?? undefined}
                      onLoad={() =>
                        setLoaded((prev) => ({ ...prev, [key]: true }))
                      }
                      src={url}
                      width={photo.width ?? undefined}
                    />
                  </Button>
                </div>
              );
            }
            return (
              <div key={key}>
                <div className="relative">
                  <ChristmasTile
                    caption={
                      photo.status === 'failed'
                        ? copy.thanks.failedPhoto
                        : label
                    }
                    className={cn(
                      photo.status === 'failed' && 'opacity-40 grayscale',
                    )}
                    lookKey={photo.lookKey}
                  />
                  {photo.status === 'failed' ? null : (
                    <span className="pointer-events-none absolute right-2.5 top-2.5 flex size-8 items-center justify-center rounded-full bg-background/70">
                      <Spinner size={ComponentSize.SM} />
                    </span>
                  )}
                </div>
              </div>
            );
          })}
        </Masonry>
      </div>
      <ImageLightbox
        index={viewerIndex ?? 0}
        items={viewerItems}
        onClose={() => setViewerIndex(null)}
        onIndexChange={setViewerIndex}
        open={viewerIndex !== null}
      />
    </>
  );
}
